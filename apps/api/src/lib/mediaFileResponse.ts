/** Resolve a single byte-range request before retrieving the representation. */
export function mediaFileRange(
  size: number,
  request: Pick<Request, 'method' | 'headers'>,
  responseHeaders: ConstructorParameters<typeof Headers>[0],
) {
  const headers = new Headers(responseHeaders);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Length', String(size));
  // Range only applies to GET. Without representation validators, an If-Range
  // condition cannot be satisfied, so deliver the complete representation.
  const range = request.method === 'GET' && !request.headers.has('If-Range')
    ? request.headers.get('Range') : null;
  if (!range) return { headers, status: 200 };

  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  let start = 0;
  let end = size - 1;
  let valid = Boolean(match && size > 0 && (match[1] || match[2]));
  if (match && valid) {
    if (match[1]) {
      start = Number(match[1]);
      const requestedEnd = match[2] ? Number(match[2]) : end;
      valid = Number.isSafeInteger(start) && Number.isSafeInteger(requestedEnd)
        && start < size && start <= requestedEnd;
      end = Math.min(requestedEnd, end);
    } else {
      const suffix = Number(match[2]);
      valid = Number.isSafeInteger(suffix) && suffix > 0;
      start = Math.max(0, size - suffix);
    }
  }
  if (!valid) {
    headers.set('Content-Range', `bytes */${size}`);
    headers.set('Content-Length', '0');
    return { headers, status: 416 };
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return { headers, status: 206, range: { start, end } };
}

/** Serve one in-memory media representation, including AVPlayer's byte probes. */
export function mediaFileResponse(
  bytes: Uint8Array,
  request: Pick<Request, 'method' | 'headers'>,
  responseHeaders: ConstructorParameters<typeof Headers>[0],
): Response {
  const { range, ...init } = mediaFileRange(bytes.byteLength, request, responseHeaders);
  return new Response(
    request.method === 'HEAD' || init.status === 416 ? null : range ? bytes.subarray(range.start, range.end + 1) : bytes,
    init,
  );
}

// Resolve byte probes before storage I/O. Legacy rows can lack a known byte size.
export async function storedMediaResponse(
  size: number | null,
  request: Request,
  headers: Record<string,string>,
  read: (range?: {start:number;end:number}) => Promise<Buffer>,
) {
  if (size == null || size <= 0) return mediaFileResponse(new Uint8Array(await read()),request,headers);
  const {range,...init}=mediaFileRange(size,request,headers);
  if(request.method==='HEAD'||init.status===416)return new Response(null,init);
  const bytes=await read(range);
  if (bytes.length !== (range ? range.end-range.start+1 : size)) {
    throw new Error('Stored media size does not match its metadata');
  }
  return new Response(new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength),init);
}
