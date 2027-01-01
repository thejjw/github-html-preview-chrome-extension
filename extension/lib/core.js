// SPDX-License-Identifier: zlib-acknowledgement
// Copyright (c) 2026 Jaewoo Jeon (@thejjw)
(function (root) {
  'use strict';
  const log = (event, meta) => globalThis.GHPreviewLog?.log(event, meta);
  const errorCode = error => globalThis.GHPreviewLog?.code(error) ?? 'unknown';
  const MAX_HTML_BYTES = 5 * 1024 * 1024;
  const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
  const HTML = /\.x?html?$|\.htm$/i;
  const encodePath = path => path.split('/').map(encodeURIComponent).join('/');
  const failure = (message, reason, stage) => Object.assign(Error(message), { reason, stage });
  const safeSourcePath = path => typeof path === 'string' && path.length <= 1024 && !/[\\\x00-\x1f]/.test(path) &&
    path.split('/').every(part => part && part !== '.' && part !== '..');
  const rejectBlocked = part => {
    if (part.truncated || part.isTruncated) throw failure('incomplete', 'truncated', 'content');
    if (part.headerInfo?.isGitLfs) throw failure('incomplete', 'lfs', 'content');
    if (part.binary || part.isBinary) throw failure('binary', 'binary', 'content');
  };

  /** Accept only canonical GitHub file routes, without credentials or tracking data. */
  function parseBlobUrl(value) {
    try {
      const url = new URL(value);
      if (url.username || url.password || url.protocol !== 'https:' || url.port) return null;
      const parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
      if (parts.some(part => !part || /[\\\x00-\x1f]/.test(part))) return null;
      const [owner, repo, action] = parts;
      if (!/^[\w.-]+$/.test(owner)) return null;
      if (url.hostname === 'gist.github.com' && /^[a-f0-9]{5,64}$/i.test(repo) &&
          (parts.length === 2 || (parts.length === 3 && SHA.test(action)))) {
        const base = url.origin + '/' + owner + '/' + repo;
        const anchor = url.hash.replace(/^#htmlpreview-?/, '#').replace(/^#$/, '');
        return { gist: true, base, sha: action, anchor, sourceUrl: base + (action ? '/' + action : '') + anchor };
      }
      if (url.hostname !== 'github.com' || !/^[\w.-]+$/.test(repo) || action !== 'blob' || parts.length < 5) return null;
      const filename = parts.at(-1);
      if (!HTML.test(filename) || filename.length > 255) return null;
      return { filename, base: url.origin + '/' + owner + '/' + repo, owner, repo,
        target: parts.slice(3).join('/'), sourceUrl: url.origin + url.pathname };
    } catch { return null; }
  }

  /** Reject incomplete or oversized text before rendering. */
  function validateHtml(html) {
    if (typeof html !== 'string' || !html.length) throw failure('empty', 'validation', 'validation');
    if (html.includes('\0')) throw failure('binary', 'validation', 'validation');
    if (html.length > MAX_HTML_BYTES || new TextEncoder().encode(html).length > MAX_HTML_BYTES) throw failure('large', 'validation', 'validation');
    return html;
  }

  /** Match one parsed GitHub payload against the requested page and validate its lines. */
  function matchPayload(data, page, remember) {
    if (!data || typeof data !== 'object') { remember('payload'); return null; }
    const layout = data.codeViewLayoutRoute || data;
    const file = data.codeViewBlobLayoutRoute || data;
    const repo = layout?.repo, path = file?.path, ref = file?.refInfo, blob = file?.blob;
    if (!blob || !repo || !path || !SHA.test(ref?.currentOid)) { remember(!blob ? 'blob' : 'metadata'); return null; }
    const requested = page.target.slice(0, -path.length - 1);
    const alias = ref.name === ref.currentOid && page.target.endsWith('/' + path) &&
      (requested === 'HEAD' || (/^[a-f0-9]{7,64}$/i.test(requested) && !SHA.test(requested) && ref.name.startsWith(requested.toLowerCase())));
    if (String(repo.ownerLogin).toLowerCase() !== page.owner.toLowerCase() ||
        String(repo.name).toLowerCase() !== page.repo.toLowerCase()) { remember('repo'); return null; }
    if ((layout.path && layout.path !== path) ||
        (layout.refInfo?.currentOid && layout.refInfo.currentOid !== ref.currentOid) ||
        (SHA.test(ref.name) && ref.name !== ref.currentOid)) {
      remember(layout.path && layout.path !== path ? 'path' : 'ref'); return null;
    }
    if (!alias && page.target !== ref.name + '/' + path) {
      remember(page.target.endsWith('/' + path) ? 'ref' : 'path'); return null;
    }
    const styled = data['codeViewBlobLayoutRoute.StyledBlob'] || blob;
    for (const part of [data, file, blob, styled]) rejectBlocked(part);
    const lines = styled.rawLines || blob.rawLines || blob.rawBlob;
    if (!Array.isArray(lines) || !lines.every(line => typeof line === 'string')) throw failure('incomplete', 'lines', 'lines');
    const sha = ref.currentOid;
    return { ...page, path, sha, html: validateHtml(lines.join('\n')),
      pinned: page.base + '/blob/' + sha + '/' + encodePath(path),
      rawRoot: 'https://raw.githubusercontent.com/' + page.owner + '/' + page.repo + '/' + sha + '/' };
  }

  /** Read only matching GitHub blob layouts, never a partial set of visible lines. */
  function extractSource(texts, page) {
    const priority = { payload: 0, blob: 1, metadata: 2, repo: 3, path: 3, ref: 3 };
    let diagnosis;
    const remember = reason => {
      if (!diagnosis || priority[reason] >= priority[diagnosis.reason]) {
        diagnosis = failure('incomplete', reason, ['repo', 'path', 'ref'].includes(reason) ? 'match' : 'extract');
      }
    };
    for (const text of texts) {
      let data;
      try { data = JSON.parse(text).payload; } catch { continue; }
      const source = matchPayload(data, page, remember);
      if (source) return source;
    }
    throw diagnosis || failure('incomplete', 'payload', 'extract');
  }

  /** Validate an already parsed payload without re-serializing document lines. */
  function extractPayload(data, page) {
    let diagnosis;
    const remember = reason => {
      diagnosis = failure('incomplete', reason, ['repo', 'path', 'ref'].includes(reason) ? 'match' : 'extract');
    };
    const source = matchPayload(data, page, remember);
    if (source) return source;
    throw diagnosis;
  }

  /** Bound actual downloaded bytes, including decoded compressed responses. */
  async function download(url, signal, limit, charge = () => {}, headers, quiet = false) {
    try {
      const options = { credentials: 'include', cache: 'no-store', referrerPolicy: 'no-referrer', signal };
      if (headers) options.headers = headers;
      const response = await fetch(url, options);
      // Retry only explicit transient responses, before reading a body. Never retry access denials.
      if ([429, 500, 502, 503, 504].includes(response.status)) {
        const retry = response.headers.get('Retry-After');
        const wait = retry === null ? 350 : /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
        await response.body?.cancel();
        if (!Number.isFinite(wait) || wait > 3000) throw Error('unavailable');
        await new Promise((resolve, reject) => {
          signal?.throwIfAborted();
          const abort = () => { clearTimeout(timer); reject(signal.reason); };
          const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, Math.max(100, wait));
          signal?.addEventListener('abort', abort, { once: true });
        });
        log('fetch.retry', { status: response.status });
        return await readResponse(await fetch(url, options), limit, charge);
      }
      return await readResponse(response, limit, charge);
    } catch (error) {
      const code = errorCode(error);
      if (!quiet && code !== 'aborted') log('fetch.error', { code });
      throw error;
    }
  }

  async function readResponse(response, limit, charge) {
    if (!response.ok || !response.body) {
      const error = Error([401,403].includes(response.status) ? 'access' : 'unavailable');
      error.status = response.status;
      throw error;
    }
    const reader = response.body.getReader(), chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        charge(value.length);
        if (size > limit) throw Error('large');
        chunks.push(value);
      }
    } catch (error) { await reader.cancel(); throw error; }
    return { data: new Blob(chunks), url: new URL(response.url), type: response.headers.get('content-type') || '' };
  }

  /** Collect GitHub payload candidates and a safe response shape without exposing content. */
  function responsePayloads(text, type) {
    const trimmed = text.trimStart();
    if (!trimmed) return { texts: [], shape: 'empty' };
    if (/json/i.test(type) || /^[{[]/.test(trimmed)) return { texts: [text], shape: 'json' };
    const texts = [];
    for (const [, attrs, body] of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\btype=["']application\/json["']/i.test(attrs) || /\bdata-target=["']react-app\.embeddedData["']/i.test(attrs)) texts.push(body);
    }
    return { texts, shape: /html/i.test(type) || trimmed.startsWith('<') ? 'html' : 'other' };
  }

  /** Fetch GitHub's layout and SHA-pinned styled JSON payloads. */
  async function layoutSource(page, signal) {
    const unsupported = stage => Object.assign(Error('unavailable'), { routeUnsupported: stage });
    const layoutUrl = page.base + '/_layout/' + page.sourceUrl.slice((page.base + '/blob/').length);
    let layout;
    try {
      layout = await download(layoutUrl, signal, 32 * 1024 * 1024, () => {}, { Accept: 'application/json' }, true);
    } catch (error) {
      if ([404, 405, 410].includes(error.status)) throw unsupported('layout');
      throw error;
    }
    if (layout.url.href !== layoutUrl) throw failure('unavailable', 'redirect', 'layout');
    let envelope;
    try { envelope = JSON.parse(await layout.data.text()); } catch { throw unsupported('layout'); }
    const route = envelope?.payload?.codeViewBlobLayoutRoute;
    if (!route || typeof route !== 'object') throw unsupported('layout');
    const ref = route.refInfo, path = route.path, blob = route.blob;
    if (!blob || typeof blob !== 'object') throw failure('incomplete', 'blob', 'layout');
    if (!ref || typeof ref !== 'object' || typeof ref.name !== 'string' || !ref.name || ref.name.length > 1024) {
      throw failure('incomplete', 'metadata', 'layout');
    }
    if (!safeSourcePath(path) || !HTML.test(path)) throw failure('incomplete', 'path', 'layout');
    if (!SHA.test(ref.currentOid)) throw failure('incomplete', 'ref', 'layout');
    if (SHA.test(ref.name) && ref.name !== ref.currentOid) throw failure('incomplete', 'ref', 'layout');
    const display = parseBlobUrl(blob.displayUrl);
    if (!display || display.gist || display.base.toLowerCase() !== page.base.toLowerCase()) {
      throw failure('incomplete', display ? 'repo' : 'metadata', 'layout');
    }
    if (display.target !== ref.name + '/' + path) {
      throw failure('incomplete', display.target.endsWith('/' + path) ? 'ref' : 'path', 'layout');
    }
    const requested = page.target.slice(0, -path.length - 1);
    const alias = ref.name === ref.currentOid && page.target.endsWith('/' + path) &&
      (requested === 'HEAD' || (/^[a-f0-9]{7,64}$/i.test(requested) && !SHA.test(requested) && ref.name.startsWith(requested.toLowerCase())));
    if (!alias && page.target !== ref.name + '/' + path) {
      throw failure('incomplete', page.target.endsWith('/' + path) ? 'ref' : 'path', 'layout');
    }
    for (const part of [envelope.payload, route, blob]) rejectBlocked(part);
    const styledUrl = page.base + '/_styled/' + ref.currentOid + '/' + encodePath(path);
    let styled;
    try {
      styled = await download(styledUrl, signal, 32 * 1024 * 1024, () => {}, { Accept: 'application/json' }, true);
    } catch (error) {
      if ([404, 405, 410].includes(error.status)) throw unsupported('styled');
      throw error;
    }
    if (styled.url.href !== styledUrl) throw failure('unavailable', 'redirect', 'styled');
    let styledEnvelope;
    try { styledEnvelope = JSON.parse(await styled.data.text()); } catch { throw unsupported('styled'); }
    const styledBlob = styledEnvelope?.payload?.['codeViewBlobLayoutRoute.StyledBlob'];
    if (!styledBlob || typeof styledBlob !== 'object') throw unsupported('styled');
    const payload = {
      codeViewLayoutRoute: { repo: { ownerLogin: page.owner, name: page.repo }, path, refInfo: ref },
      codeViewBlobLayoutRoute: { refInfo: ref, path, blob },
      'codeViewBlobLayoutRoute.StyledBlob': styledBlob
    };
    return { ...extractPayload(payload, page), primary: 'layout' };
  }

  /** Prefer the validated layout/styled route, then blob HTML and plain on recoverable payload gaps. */
  async function fetchSource(value, signal) {
    const page = parseBlobUrl(value);
    if (!page || page.gist) throw Error('unavailable');
    const missingPayload = error => error?.stage === 'extract' && ['payload', 'blob', 'metadata'].includes(error.reason);
    try {
      return await layoutSource(page, signal);
    } catch (error) {
      if (!error?.routeUnsupported) throw error;
      signal?.throwIfAborted?.();
      log('source.fallback', { via: 'html', reason: 'unsupported', stage: error.routeUnsupported });
    }
    const attempt = async url => {
      const { data, url: final, type } = await download(url, signal, 32 * 1024 * 1024, () => {}, { Accept: 'text/html' });
      if (parseBlobUrl(final)?.sourceUrl !== page.sourceUrl) throw failure('unavailable', 'redirect', 'fetch');
      return responsePayloads(await data.text(), type);
    };
    const first = await attempt(page.sourceUrl);
    try {
      return { ...extractSource(first.texts, page), recovered: 'html' };
    } catch (error) {
      if (!missingPayload(error)) throw error;
      signal?.throwIfAborted?.();
      log('source.fallback', { via: 'plain', reason: error.reason, shape: first.shape, candidates: first.texts.length });
      let plain;
      try {
        plain = await attempt(page.sourceUrl + '?plain=1');
      } catch (next) {
        log('source.fallback', { via: 'plain', reason: 'exhausted' });
        throw next;
      }
      try {
        return { ...extractSource(plain.texts, page), recovered: 'plain' };
      } catch (next) {
        log('source.fallback', { via: 'plain', reason: 'exhausted', shape: plain.shape, candidates: plain.texts.length });
        if (next && typeof next === 'object') Object.assign(next, { shape: plain.shape, candidates: plain.texts.length });
        throw next;
      }
    }
  }

  /** Only the complete PR diff carries the current head, not a commit range. */
  function pullRequest(value) {
    return /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(value) &&
      new URL(value).href === value;
  }

  /** Resolve an unambiguous diff head from a bounded, same-PR GitHub response. */
  async function checkRevision(pr, signal) {
    if (!pullRequest(pr)) throw Error('prFailed');
    const { data, url } = await download(pr + '/files', signal, 32 * 1024 * 1024);
    const path = (url.origin + url.pathname).toLowerCase(), base = pr.toLowerCase();
    if (![base + '/files', base + '/changes'].includes(path)) throw Error('prFailed');
    const html = await data.text(), heads = new Set();
    for (const [, src] of html.matchAll(/<details-menu\b[^>]*?\ssrc=["']([^"']*\/show_toc\?[^"']+)["']/gi)) {
      const toc = new URL(src.replaceAll('&amp;', '&'), pr);
      const head = toc.searchParams.get('sha2');
      if ((toc.origin + toc.pathname).toLowerCase() === base + '/show_toc' && SHA.test(head)) heads.add(head);
    }
    for (const [, text] of html.matchAll(/<script\b[^>]*data-target=["']react-app\.embeddedData["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      let data;
      try { data = JSON.parse(text).payload; } catch { continue; }
      const info = pullMetadata(data, pr);
      if (info) heads.add(info.head);
    }
    if (heads.size !== 1) throw Error('prFailed');
    return heads.values().next().value;
  }

  /** Require the embedded record's repository, PR and revision to agree. */
  function pullMetadata(data, url) {
    const pr = data?.pullRequest || data?.pullRequestData?.pullRequest;
    const repo = pr?.baseRepository?.nameWithOwner || data?.repository?.nameWithOwner ||
      (data?.repo?.ownerLogin && data.repo.ownerLogin + '/' + data.repo.name);
    if (!pr || !repo || ('https://github.com/' + repo + '/pull/' + pr.number).toLowerCase() !== url.toLowerCase()) return null;
    const diff = data.diffEntryData || data.diff || data;
    const head = diff.endOid || pr.headRefOid || pr.headSha;
    const base = diff.startOid || pr.mergeBaseOid || pr.mergeBaseSha;
    if (!SHA.test(head)) return null;
    const headRepo = head === (pr.headRefOid || pr.headSha) ? pr.headRepository?.nameWithOwner : '';
    return { head, headRepo, base: SHA.test(base) ? base : '', files: diff.diffEntries || diff.entries || data.fileTree?.items || pr.files?.nodes };
  }

  /** The first slash separates a pinned object ID from its complete path. */
  function splitTarget(page) {
    const index = page.target.indexOf('/');
    return { revision: page.target.slice(0, index), path: page.target.slice(index + 1) };
  }
  const api = { parseBlobUrl, validateHtml, extractSource, fetchSource, download, encodePath, MAX_HTML_BYTES, SHA, HTML,
    pullRequest, checkRevision, pullMetadata, splitTarget };
  if (typeof module === 'object') module.exports = api;
  else root.GitHubHtmlPreview = api;
})(globalThis);
