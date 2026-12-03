import {Component, ElementRef, forwardRef, Input, OnDestroy, OnInit, Renderer2, ViewChild} from '@angular/core';
import {ControlValueAccessor, NG_VALUE_ACCESSOR} from '@angular/forms';
import {Subscription} from 'rxjs';
import {ActionSheetController, AlertController, Platform} from '@ionic/angular';
import {CameraService} from '../../providers/camera.service';
import {AwsService} from '../../providers/aws.service';
import { resolvedStoredImageUrl } from '../../providers/stored-image-url';
import {BACKEND_IMAGE_EXTENSIONS, acceptAttribute, uploadAlertMessage} from '../../providers/upload-formats';
import {civilIdPreviewUrl} from '../../providers/civil-id-photo';

@Component({
  selector: 'app-image-upload',
  templateUrl: './image-upload.component.html',
  styleUrls: ['./image-upload.component.scss'],
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => ImageUploadComponent),
      multi: true
    }
  ]
})
export class ImageUploadComponent implements ControlValueAccessor, OnInit, OnDestroy {
  // File input used for browser fallback when no cordova is available
    @ViewChild('fileInput') fileInput: ElementRef;

  // Default value the form element should have
  // (In case an image has already been uploaded for it)
  _value: string;

  // Icon to use, by default its a regular image icon
  @Input() label = 'Photo';
  // Icon to use, by default its a regular image icon
  @Input() icon = 'image-outline';
  // File prefix when uploading to S3
  @Input() prefix = 'image';

  @Input() iconSrc;
  
  @Input() labelNoImage;

  /** Resolved URL for an existing profile photo (from backend). */
  @Input() photoUrl: string;

  /** Resolved URL for an existing company logo or commercial licence. Null means unavailable. */
  @Input() previewUrl?: string | null;
  
  // Used for link generation after upload
  public bucketUrl: string;
  private _bucketUrlTemporary: string;
  private _bucketUrlPermanent: string;

  // Progress variables
  public isUploading = false;

  public newUpload;
  public acceptedFormats = acceptAttribute(BACKEND_IMAGE_EXTENSIONS);
  /** Filename uploaded in this control session. Existing saved values do not match it. */
  private uploadedTempName: string | null = null;
  private sessionObjectUrl = '';
  private pendingLicenceFile: Blob | null = null;
  private previewFailedSrc = '';
  private uploadGeneration = 0;
  private pendingCivilKey = '';
  private pendingCivilUrl = '';
  private activeAbort: (() => void) | null = null;
  private uploadSub: Subscription | null = null;

  // the method set in registerOnChange, it is just
  // a placeholder for a method that takes one parameter,
  // we use it to emit changes back to the form
  private _propagateChange = (_: any) => {};

  constructor(
    private _platform: Platform,
    private _renderer: Renderer2,
    private _awsService: AwsService,
    private _cameraService: CameraService,
    private _actionSheetCtrl: ActionSheetController,
    private _alertCtrl: AlertController,
  ) {
    this._bucketUrlPermanent = this._awsService.permanentBucketUrl + 'photos/';
    this._bucketUrlTemporary = this._awsService.bucketUrl;

    // By Default, use the permanent bucket url
    this.bucketUrl = this._bucketUrlPermanent;
  }

  ngOnInit() {
  }

  getPreviewSrc(): string {
    if (this.prefix === 'commercial_licence') {
      if (this.uploadedTempName && this._value === this.uploadedTempName && this.sessionObjectUrl) {
        return this.sessionObjectUrl;
      }
      if (this.previewUrl && this.previewUrl.indexOf('blob:') === 0) {
        return this.previewUrl;
      }
      return '';
    }

    if (this.prefix === 'civilfront' || this.prefix === 'civilback') {
      return civilIdPreviewUrl({
        value: this._value,
        pendingKey: this.pendingCivilKey,
        pendingPublicUrl: this.pendingCivilUrl,
        permanentBase: this._awsService.permanentBucketUrl,
      });
    }

    if (this.uploadedTempName && this._value === this.uploadedTempName) {
      return this._bucketUrlTemporary + this._value;
    }

    if (this.prefix === 'photo') {
      return this._awsService.getCandidatePersonalPhotoUrl({
        candidate_personal_photo: this._value,
        candidate_personal_photo_url: this.photoUrl,
      }) || '';
    }

    if (this.prefix === 'logo') {
      return resolvedStoredImageUrl(this.previewUrl, this._value, this._awsService.cloudinaryUrl) || '';
    }

    if (!this._value) {
      return '';
    }

    return this.bucketUrl + this._value;
  }

  previewBroken(): boolean {
    const src = this.getPreviewSrc();
    return !!src && this.previewFailedSrc === src;
  }

  onPreviewError() {
    this.previewFailedSrc = this.getPreviewSrc();
  }

  /**
   * Upload Photo button clicked
   * - On Native device, load native camera/gallery
   * - On Browser, trigger a click on the html file input
   */
  async uploadBtnClicked(event){
    // If already uploading, do nothing, just return
    if (this.isUploading) { return; }

    if (this._platform.is('cordova')){
      // Display action sheet giving user option of camera vs local filesystem.
      const actionSheet = await this._actionSheetCtrl.create({
        header: 'Select image source',
        buttons: [
          {
            text: 'Load from Library',
            handler: () => {
              this._cameraService.getImageFromLibrary().then((nativeImageFilePath) => {
                // Upload and process for progress
                this.uploadFileViaNativeFilePath(nativeImageFilePath);
              }, (err) => {
                // Error getting picture
                // alert("Error getting picture from Library: " + JSON.stringify(err));
                console.log('Error getting picture from Library: ' + JSON.stringify(err));
              });
            }
          },
          {
            text: 'Use Camera',
            handler: () => {
              this._cameraService.getImageFromCamera().then((nativeImageFilePath) => {
                // Upload and process for progress
                this.uploadFileViaNativeFilePath(nativeImageFilePath);
              }, (err) => {
                // Error getting picture
                // alert("Error getting picture from Camera: " + JSON.stringify(err));
                console.log('Error getting picture from Camera: ' + JSON.stringify(err));
              });
            }
          }
        ]
      });
      actionSheet.present();

    }else{
      // Trigger click event on regular HTML file input
      // let event = new MouseEvent('click', {bubbles: true});
      // this._renderer.invokeElementMethod(this.fileInput.nativeElement, 'dispatchEvent', [event]);
      // this._renderer.selectRootElement(this.fileInput.nativeElement).scrollIntoView()
      // this.fileInput.nativeElement.focus();
      // this._renderer.selectRootElement('#fileInput').focus();
      this.fileInput.nativeElement.click();    // And also this with @ViewChild
    }
  }


  /**
   * Upload the selected file through regular HTML file input
   * This method will only be called if the target is not a cordova app.
   * @param  {any} $event
   */
  uploadFileViaHtmlFileInput($event){
    const fileList: FileList = $event.target.files;

    // Check if files available
    if (fileList.length > 0){
      const file = fileList.item(0);

      // Keep the previous preview until this upload succeeds.
      if (this.prefix === 'commercial_licence') {
        this.holdPendingLicence(file);
      }
      const purpose = this.prefix === 'commercial_licence' ? 'commercial-licence' : null;
      const uploadObservable = this._awsService.uploadFile(file, BACKEND_IMAGE_EXTENSIONS, purpose);
      this.processFileUpload(uploadObservable);
    }
  }

  /**
   * Upload the selected file through regular HTML file input
   * This method will only be called if the target is not a cordova app.
   * @param  {any} path
   */
  uploadFileViaNativeFilePath(path){
    const generation = ++this.uploadGeneration;
    const purpose = this.prefix === 'commercial_licence' ? 'commercial-licence' : null;
    const onFile = this.prefix === 'commercial_licence'
      ? (file: Blob) => {
        if (generation !== this.uploadGeneration) {
          return;
        }
        this.holdPendingLicence(file);
      }
      : null;
    this._awsService.uploadNativePath(path, BACKEND_IMAGE_EXTENSIONS, purpose, onFile)
      .then((uploadObservable) => {
        if (generation !== this.uploadGeneration) {
          return;
        }
        this.processFileUpload(uploadObservable, generation);
      })
      .catch((err) => {
        if (generation !== this.uploadGeneration) {
          return;
        }
        this.discardPendingLicence();
        alert(err);
      });
  }

  /**
   * Process S3 upload by subscribing to progress observable
   * @param  {} uploadObservable
   */
  processFileUpload(uploadObservable, generation = ++this.uploadGeneration){
    if (generation !== this.uploadGeneration) {
      return;
    }
    if (this.activeAbort) {
      const abort = this.activeAbort;
      this.activeAbort = null;
      abort();
    }
    if (this.uploadSub) {
      this.uploadSub.unsubscribe();
      this.uploadSub = null;
    }

    // Create Temporary Transfer Record
    this.newUpload = {
      name: 'Preparing file for upload',
      status: 'uploading',
      loaded: 0,
      total: 100,
      link: ''
    };

    // Show File Upload Indicator based on which file is being uploaded
    this.isUploading = true;

    // Process Upload and Display Progress
    this.uploadSub = uploadObservable.subscribe((progress) => {
      if (generation !== this.uploadGeneration) {
        return;
      }
      if (progress && typeof progress.abort === 'function') {
        this.activeAbort = () => progress.abort();
        return;
      }

      // Update progress, possibly create emitter for this data if needed
      if (progress.loaded &&  progress.loaded != progress.total){
        this.newUpload.status = 'uploading';
        this.newUpload.loaded = progress.loaded;
        this.newUpload.total = progress.total;
      }
      // If Multipart upload (big file), Key with capital "K"
      if (progress.key || progress.Key){
        this.newUpload.name = progress.key ? progress.key : progress.Key;
        if (this.isCivilPhoto() && progress.Location) {
          this.pendingCivilKey = this.newUpload.name;
          this.pendingCivilUrl = progress.Location;
        } else {
          this.newUpload.link = this._bucketUrlTemporary + this.newUpload.name;
        }
      }
    }, async (err) => {
      if (generation !== this.uploadGeneration) {
        return;
      }
      this.activeAbort = null;
      this.discardPendingLicence();
      this.newUpload.status = 'error';
      const alert = await this._alertCtrl.create({
        header: 'Error',
        message: uploadAlertMessage(err, 'Error while uploading file!'),
        buttons: ['Okay']
      });
      await alert.present();
      // Hide File Upload Indicator based on which file is being uploaded
      this.isUploading = false;
    }, () => {
      if (generation !== this.uploadGeneration) {
        return;
      }
      this.activeAbort = null;
      this.newUpload.status = 'complete';
      // Hide File Upload Indicator based on which file is being uploaded
      this.isUploading = false;
      // A Civil ID preview uses the upload's own public address until Save.
      if (!this.isCivilPhoto()) {
        this.bucketUrl = this._bucketUrlTemporary;
      }
      this.commitPendingLicence();
      this.uploadedTempName = this.newUpload.name;
      this.previewFailedSrc = '';
      // Set the new value of this file upload
      this.value = this.newUpload.name;
    });
  }

  /**
   * Getter for Value
   */
  get value() {
    return this._value;
  }
  /**
   * Setter for Value
   */
  set value(val) {
    this._value = val;
    // Notify of changes
    this._propagateChange(this._value);
  }

  /**
   * ControlValueAccessor interface methods
   * - They allow this component to be used as a form element (with validation and ngModel)
   */

  /**
   * Called on form Init / Update
   * @param {*} obj
   */
  writeValue(obj: any) {
    if (obj && obj === this.pendingCivilKey) {
      this._value = obj;
      return;
    }
    this.pendingCivilKey = '';
    this.pendingCivilUrl = '';
    if (obj) {
      this.value = obj;
    }
  }

  private isCivilPhoto() {
    return this.prefix === 'civilfront' || this.prefix === 'civilback';
  }

  /**
   * Propogate change on change, notify outside world of changes
   * @param {any} fn
   */
  registerOnChange(fn) {
    this._propagateChange = fn;
  }

  /**
   * Called on touch/ element blur
   */
  registerOnTouched() {}

  /**
   * return file name 
   */
  getFileName(path) {
    return path.split(/[\\/]/).pop();  
  }

  ngOnDestroy() {
    this.uploadGeneration++;
    if (this.activeAbort) {
      this.activeAbort();
      this.activeAbort = null;
    }
    if (this.uploadSub) {
      this.uploadSub.unsubscribe();
      this.uploadSub = null;
    }
    this.discardPendingLicence();
    this.replaceSessionObjectUrl(null);
  }

  private holdPendingLicence(file: Blob) {
    this.pendingLicenceFile = file;
  }

  private discardPendingLicence() {
    this.pendingLicenceFile = null;
  }

  private commitPendingLicence() {
    if (this.prefix !== 'commercial_licence' || !this.pendingLicenceFile) {
      return;
    }
    this.replaceSessionObjectUrl(this.pendingLicenceFile);
    this.pendingLicenceFile = null;
  }

  private replaceSessionObjectUrl(file: Blob | null) {
    if (this.sessionObjectUrl) {
      URL.revokeObjectURL(this.sessionObjectUrl);
      this.sessionObjectUrl = '';
    }
    if (file) {
      this.sessionObjectUrl = URL.createObjectURL(file);
    }
  }
}
