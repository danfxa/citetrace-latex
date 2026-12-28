const PDF_BUCKET = "reference-pdfs";

let bucketEnsured = false;

function getStorageConfig() {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? "";
  const baseUrl = rawUrl.replace(/\/+$/, "").replace(/\/rest\/v1$/i, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? "";
  const key = serviceKey || anonKey;
  return { baseUrl, key, hasServiceKey: Boolean(serviceKey) };
}

export function isSupabaseStorageEnabled(): boolean {
  const { baseUrl, key } = getStorageConfig();
  return Boolean(baseUrl && key);
}

function buildStorageHeaders(
  key: string,
  includeBearerFallback = false,
  extra: Record<string, string> = {}
): Record<string, string> {
  const isLegacyJwt = key.startsWith("eyJ");
  return {
    apikey: key,
    ...(isLegacyJwt || includeBearerFallback
      ? { Authorization: `Bearer ${key}` }
      : {}),
    ...extra,
  };
}

async function storageFetch(
  endpointPath: string,
  init: Omit<RequestInit, "headers"> & { extraHeaders?: Record<string, string> }
): Promise<Response> {
  const { baseUrl, key } = getStorageConfig();
  if (!baseUrl || !key) {
    throw new Error("Supabase Storage belum dikonfigurasi.");
  }
  const url = `${baseUrl}/storage/v1${endpointPath}`;
  const { extraHeaders = {}, ...rest } = init;

  let res = await fetch(url, {
    ...rest,
    headers: buildStorageHeaders(key, false, extraHeaders),
    cache: "no-store",
  });

  // Fallback for gateways expecting Authorization header alongside apikey
  if ((res.status === 401 || res.status === 403) && !key.startsWith("eyJ")) {
    res = await fetch(url, {
      ...rest,
      headers: buildStorageHeaders(key, true, extraHeaders),
      cache: "no-store",
    });
  }

  return res;
}

function sanitizeSegment(seg: string): string {
  return seg.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "") || "file";
}

function buildObjectPath(projectId: string, filename: string): string {
  const safeProj = sanitizeSegment(projectId || "default");
  const safeFile = sanitizeSegment(filename);
  return `${safeProj}/${safeFile}`;
}

export async function ensurePdfBucket(): Promise<void> {
  if (bucketEnsured) return;
  const checkRes = await storageFetch(`/bucket/${PDF_BUCKET}`, {
    method: "GET",
  });
  if (checkRes.ok) {
    bucketEnsured = true;
    return;
  }

  const createRes = await storageFetch(`/bucket`, {
    method: "POST",
    extraHeaders: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: PDF_BUCKET,
      name: PDF_BUCKET,
      public: false,
      file_size_limit: 52428800, // 50 MB
      allowed_mime_types: ["application/pdf"],
    }),
  });

  if (createRes.ok || createRes.status === 409) {
    bucketEnsured = true;
    return;
  }

  const errText = await createRes.text().catch(() => "");
  throw new Error(
    `Gagal menyiapkan bucket Supabase Storage (${createRes.status}): ${errText.slice(0, 180)}`
  );
}

export async function uploadPdfToSupabaseStorage(
  projectId: string,
  filename: string,
  bytes: Buffer
): Promise<string> {
  await ensurePdfBucket();
  const objectPath = buildObjectPath(projectId, filename);
  const encodedPath = objectPath
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");

  const res = await storageFetch(`/object/${PDF_BUCKET}/${encodedPath}`, {
    method: "POST",
    extraHeaders: {
      "Content-Type": "application/pdf",
      "x-upsert": "true",
    },
    body: new Uint8Array(bytes),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Gagal mengunggah PDF ke Supabase Storage (${res.status}): ${errText.slice(0, 180)}`
    );
  }

  return objectPath;
}

export async function createSignedPdfUploadUrl(
  projectId: string,
  filename: string
): Promise<{ uploadUrl: string; token: string; objectPath: string }> {
  await ensurePdfBucket();
  const { baseUrl } = getStorageConfig();
  const objectPath = buildObjectPath(projectId, filename);
  const encodedPath = objectPath
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");

  const res = await storageFetch(
    `/object/upload/sign/${PDF_BUCKET}/${encodedPath}`,
    {
      method: "POST",
      extraHeaders: {
        "Content-Type": "application/json",
        "x-upsert": "true",
      },
      body: JSON.stringify({}),
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Gagal membuat signed upload URL (${res.status}): ${errText.slice(0, 180)}`
    );
  }

  const data = (await res.json()) as { url?: string; token?: string };
  if (!data.url) {
    throw new Error("Signed upload URL kosong dari Supabase Storage.");
  }

  const fullUploadUrl = data.url.startsWith("http")
    ? data.url
    : `${baseUrl}/storage/v1${data.url.startsWith("/") ? "" : "/"}${data.url}`;

  return {
    uploadUrl: fullUploadUrl,
    token: data.token ?? "",
    objectPath,
  };
}

export async function createSignedPdfDownloadUrl(
  projectId: string,
  filename: string,
  expiresInSeconds = 3600
): Promise<string | null> {
  const { baseUrl } = getStorageConfig();
  const objectPath = buildObjectPath(projectId, filename);
  const encodedPath = objectPath
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");

  const res = await storageFetch(`/object/sign/${PDF_BUCKET}/${encodedPath}`, {
    method: "POST",
    extraHeaders: { "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: expiresInSeconds }),
  });
  if (!res.ok) return null;

  const data = (await res.json()) as { signedURL?: string; signedUrl?: string };
  const rawSigned = data.signedURL || data.signedUrl;
  if (!rawSigned) return null;

  return rawSigned.startsWith("http")
    ? rawSigned
    : `${baseUrl}/storage/v1${rawSigned.startsWith("/") ? "" : "/"}${rawSigned}`;
}

export async function downloadPdfFromSupabaseStorage(
  projectId: string,
  filename: string
): Promise<Buffer | null> {
  const objectPath = buildObjectPath(projectId, filename);
  const encodedPath = objectPath
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");

  const res = await storageFetch(`/object/${PDF_BUCKET}/${encodedPath}`, {
    method: "GET",
  });
  if (!res.ok) return null;
  const arr = await res.arrayBuffer();
  return Buffer.from(arr);
}

export async function deletePdfFromSupabaseStorage(
  projectId: string,
  filename: string
): Promise<void> {
  const objectPath = buildObjectPath(projectId, filename);
  const encodedPath = objectPath
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");

  await storageFetch(`/object/${PDF_BUCKET}/${encodedPath}`, {
    method: "DELETE",
  }).catch(() => {});
}
