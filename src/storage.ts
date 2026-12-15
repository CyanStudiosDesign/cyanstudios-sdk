import { identifier, recordId } from "./client.js";
import type { CyanTransport } from "./client.js";
import type {
  FileMetadata,
  FileTarget,
  Message,
  RequestOptions,
  StoredFile,
  UploadOptions,
} from "./types.js";

function filePath(target: FileTarget): string {
  if (!target)
    throw new TypeError("Files require a collection, recordId and field.");
  return `/api/${identifier(target.collection)}/${recordId(target.recordId)}/files/${identifier(target.field)}`;
}

export const storage = {
  bucket(client: CyanTransport, bucket: string) {
    const root = "/api/storage/v1";
    const objectPath = (id: string) =>
      `${root}/objects/${encodeURIComponent(id)}`;
    return {
      upload(
        file: Blob,
        options?: RequestOptions & { filename?: string },
      ): Promise<import("./types.js").BucketObject> {
        const body = new FormData();
        body.set(
          "file",
          file,
          options?.filename ?? (file instanceof File ? file.name : "upload"),
        );
        return client.request(
          `${root}/buckets/${encodeURIComponent(bucket)}/objects`,
          { ...options, method: "POST", body },
        );
      },
      list(
        page = 1,
        options?: RequestOptions,
      ): Promise<import("./types.js").BucketObject[]> {
        return client.request(
          `${root}/buckets/${encodeURIComponent(bucket)}/objects?page=${page}`,
          options,
        );
      },
      url(id: string): string {
        return client.url(objectPath(id));
      },
      download(id: string, options?: RequestOptions): Promise<Blob> {
        return client.request(objectPath(id), {
          ...options,
          responseType: "blob",
        });
      },
      delete(id: string, options?: RequestOptions): Promise<Message> {
        return client.request(objectPath(id), { ...options, method: "DELETE" });
      },
      async signedUrl(
        id: string,
        expiresIn = 60,
        options?: RequestOptions,
      ): Promise<string> {
        const result = await client.request<{ path: string }>(
          objectPath(id) + "/sign",
          { ...options, method: "POST", body: { expires_in: expiresIn } },
        );
        return client.url(result.path);
      },
    };
  },

  async upload(
    client: CyanTransport,
    file: Blob,
    options: UploadOptions,
  ): Promise<StoredFile> {
    const path = filePath(options);
    if (!(file instanceof Blob)) throw new TypeError("Upload a File or Blob.");
    const form = new FormData();
    const filename =
      options.filename ??
      ("name" in file && typeof file.name === "string" ? file.name : "upload");
    form.append("file", file, filename);
    const metadata = await client.request<FileMetadata>(path, {
      ...options,
      method: "POST",
      body: form,
    });
    return {
      ...metadata,
      collection: options.collection,
      recordId: options.recordId,
      field: options.field,
    };
  },
  /** Public URL only. Protected files require download(), which sends the bearer token. */
  url(client: CyanTransport, target: FileTarget): string {
    return client.url(filePath(target));
  },
  download(
    client: CyanTransport,
    target: FileTarget,
    options?: RequestOptions,
  ): Promise<Blob> {
    return client.request(filePath(target), {
      ...options,
      responseType: "blob",
    });
  },
  /** Clears the current file in this record field, including its stored bytes. */
  delete(
    client: CyanTransport,
    target: FileTarget,
    options?: RequestOptions,
  ): Promise<Message> {
    return client.request(filePath(target), { ...options, method: "DELETE" });
  },
};

export type {
  FileMetadata,
  FileTarget,
  StoredFile,
  UploadOptions,
} from "./types.js";
