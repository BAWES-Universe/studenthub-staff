import { Observable, Observer } from 'rxjs';
import { fileExtension, unsupportedFormatMessage } from './upload-formats';

export const TEMP_UPLOAD_HOST = 'studenthub-public-anyone-can-upload-24hr-expiry.s3.eu-west-2.amazonaws.com';

const UNAVAILABLE = 'Temporary upload is unavailable.';
const FAILED = 'Temporary upload failed.';
const PUBLIC_LICENCE = 'The licence upload was not private. Refresh the page and try again.';

export interface TempUploadSubscription {
    unsubscribe(): void;
}

export interface TempUploadPost {
    subscribe(
        next: (body: any) => void,
        error: (err: any) => void
    ): TempUploadSubscription;
}

export interface UploadFileLike {
    name?: string;
    type?: string;
    size: number;
}

export interface TempUploadOptions {
    file: UploadFileLike | null;
    maxBytes: number;
    oversizedMessage: string;
    presignUrl: string;
    token: string;
    uploadHost: string;
    allowedExtensions?: string[];
    post: (url: string, body: Record<string, unknown>, headers: Record<string, string>) => TempUploadPost;
    createRequest?: () => XMLHttpRequest;
    purpose?: string;
}

/**
 * Staff temporary upload.
 *
 * The first event is an abort handle with no progress type and no Key, so
 * existing pages that assign currentTarget in that branch can call abort().
 * Key and Location are emitted only after the PUT returns success.
 * Errors are fixed sentences and never include the token or the signed URL.
 */
export function uploadTemporaryFile(options: TempUploadOptions): Observable<any> {
    return new Observable((observer: Observer<any>) => {
        const file = options.file;
        if (!file) {
            observer.error(new Error('File is required'));
            return;
        }

        if (file.size > options.maxBytes) {
            observer.error(new Error(options.oversizedMessage));
            return;
        }

        if (options.allowedExtensions) {
            const extension = fileExtension(file.name || '');
            const accepted = options.allowedExtensions.some((item) => String(item).toLowerCase() === extension);
            if (!accepted) {
                observer.error(new Error(unsupportedFormatMessage(options.allowedExtensions)));
                return;
            }
        }

        if (!options.token) {
            observer.error(new Error(UNAVAILABLE));
            return;
        }

        let xhr: XMLHttpRequest | null = null;
        let subscription: TempUploadSubscription | null = null;
        let cancelled = false;
        let settled = false;

        const fail = (message: string) => {
            if (cancelled || settled) {
                return;
            }
            settled = true;
            observer.error(new Error(message));
        };

        const handle = {
            abort: () => {
                cancelled = true;
                if (subscription) {
                    subscription.unsubscribe();
                }
                if (xhr) {
                    xhr.abort();
                }
            }
        };

        observer.next(handle);

        const body: Record<string, unknown> = {
            filename: file.name || 'file',
            content_type: file.type || '',
            file_size: file.size
        };
        if (options.purpose) {
            body.purpose = options.purpose;
        }
        subscription = options.post(options.presignUrl, body, {
            Authorization: 'Bearer ' + options.token,
            Accept: 'application/json'
        }).subscribe((body) => {
            if (cancelled || settled) {
                return;
            }

            if (!isPresignedPut(body, options.uploadHost, options.presignUrl)) {
                fail(UNAVAILABLE);
                return;
            }

            if (options.purpose === 'commercial-licence') {
                const acl = body.headers && body.headers['x-amz-acl'];
                const key = typeof body.key === 'string' ? body.key : '';
                if (acl !== 'private' || key.indexOf('privatelicence-') !== 0 || key.indexOf('/') !== -1) {
                    fail(PUBLIC_LICENCE);
                    return;
                }
            }

            const createRequest = options.createRequest || (() => new XMLHttpRequest());
            xhr = createRequest();
            xhr.open('PUT', body.upload_url);
            xhr.setRequestHeader('Content-Type', body.headers['Content-Type']);
            xhr.setRequestHeader('x-amz-acl', body.headers['x-amz-acl']);
            xhr.upload.onprogress = (event: ProgressEvent) => {
                if (cancelled || settled || !event.lengthComputable) {
                    return;
                }
                observer.next({
                    type: 'progress',
                    loaded: event.loaded,
                    total: event.total
                });
            };
            xhr.onload = () => {
                if (cancelled || settled || !xhr) {
                    return;
                }
                if (xhr.status >= 200 && xhr.status < 300) {
                    settled = true;
                    observer.next({
                        Key: body.key,
                        Location: body.public_url,
                        Bucket: body.bucket
                    });
                    observer.complete();
                    return;
                }
                fail(FAILED);
            };
            xhr.onerror = () => fail(FAILED);
            xhr.onabort = () => {
                if (!cancelled && !settled) {
                    fail('aborted');
                }
            };
            xhr.send(file as any);
        }, () => fail(UNAVAILABLE));

        return () => handle.abort();
    });
}

function isLoopbackHost(hostname: string) {
    return hostname === '127.0.0.1' || hostname === 'localhost';
}

export function isPresignedPut(body: any, uploadHost: string, apiEndpoint?: string): boolean {
    if (!body || body.method !== 'PUT' || typeof body.key !== 'string' || body.key === '') {
        return false;
    }
    if (typeof body.public_url !== 'string' || typeof body.upload_url !== 'string') {
        return false;
    }
    if (!body.headers || !body.headers['Content-Type'] || !body.headers['x-amz-acl']) {
        return false;
    }

    let uploadUrl: URL;
    let publishedUrl: URL;
    let apiUrl: URL | null = null;
    try {
        uploadUrl = new URL(body.upload_url);
        publishedUrl = new URL(body.public_url);
        if (apiEndpoint) {
            apiUrl = new URL(apiEndpoint);
        }
    } catch (err) {
        return false;
    }

    if (apiUrl && isLoopbackHost(apiUrl.hostname)) {
        return uploadUrl.protocol === 'http:'
            && publishedUrl.protocol === 'http:'
            && isLoopbackHost(uploadUrl.hostname)
            && isLoopbackHost(publishedUrl.hostname);
    }

    return uploadUrl.protocol === 'https:'
        && uploadUrl.hostname === uploadHost
        && body.public_url.indexOf('https://') === 0;
}
