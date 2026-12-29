import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(process.cwd());
const apiBase = process.env.PETA_API_URL || 'http://127.0.0.1:3200';

function parseEnv(text) {
  const result = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator > 0) result[trimmed.slice(0, separator)] = trimmed.slice(separator + 1).replace(/^"|"$/g, '');
  }
  return result;
}

const environment = parseEnv(await readFile(join(root, '.env.local'), 'utf8'));
const email = environment.OWNER_EMAIL;
const password = environment.OWNER_PASSWORD;
if (!email || !password) throw new Error('OWNER_EMAIL dan OWNER_PASSWORD diperlukan untuk UAT lampiran.');

let cookie = '';
let createdMapId = '';
const sandbox = await mkdtemp(join(tmpdir(), 'peta-attachments-uat-'));

async function api(path, init = {}) {
  const headers = new Headers(init.headers);
  if (cookie) headers.set('Cookie', cookie);
  const response = await fetch(`${apiBase}${path}`, { ...init, headers });
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : await response.arrayBuffer();
  if (!response.ok) {
    const message = payload && typeof payload === 'object' && 'error' in payload ? payload.error : `HTTP ${response.status}`;
    throw new Error(`${path}: ${message}`);
  }
  return { response, payload };
}

async function upload(mapId, nodeId, filePath, fileName, mimeType) {
  const form = new FormData();
  form.append('file', new Blob([await readFile(filePath)], { type: mimeType }), fileName);
  return (await api(`/api/v1/maps/${encodeURIComponent(mapId)}/nodes/${encodeURIComponent(nodeId)}/attachments`, {
    method: 'POST',
    body: form,
  })).payload;
}

try {
  const login = await fetch(`${apiBase}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!login.ok) throw new Error(`Login UAT gagal: HTTP ${login.status}`);
  cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  if (!cookie) throw new Error('Cookie sesi tidak diterima setelah login UAT.');

  const created = (await api('/api/v1/maps', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: `UAT Lampiran ${Date.now()}` }),
  })).payload;
  createdMapId = created.map.mapId;
  const nodeId = created.map.nodes[0].id;

  const textPath = join(sandbox, 'catatan-uat.txt');
  const imagePath = join(sandbox, 'gambar-uat.png');
  const pdfPath = join(sandbox, 'dokumen-uat.pdf');
  const docxPath = join(sandbox, 'dokumen-uat.docx');
  const docxSource = join(sandbox, 'docx-source');
  await writeFile(textPath, 'Lampiran UAT Peta Community\n', 'utf8');
  await writeFile(imagePath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  await writeFile(pdfPath, '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'utf8');
  await mkdir(join(docxSource, 'word'), { recursive: true });
  await writeFile(join(docxSource, '[Content_Types].xml'), '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>', 'utf8');
  await writeFile(join(docxSource, 'word', 'document.xml'), '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Dokumen UAT</w:t></w:r></w:p></w:body></w:document>', 'utf8');
  const zipResult = spawnSync('zip', ['-q', '-r', docxPath, '[Content_Types].xml', 'word'], { cwd: docxSource, encoding: 'utf8' });
  if (zipResult.status !== 0) throw new Error(`Fixture DOCX gagal dibuat: ${zipResult.stderr || zipResult.stdout}`);

  const textUpload = await upload(createdMapId, nodeId, textPath, 'catatan-uat.txt', 'text/plain');
  const imageUpload = await upload(createdMapId, nodeId, imagePath, 'gambar-uat.png', 'image/png');
  const pdfUpload = await upload(createdMapId, nodeId, pdfPath, 'dokumen-uat.pdf', 'application/pdf');
  const docxUpload = await upload(createdMapId, nodeId, docxPath, 'dokumen-uat.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  if (textUpload.attachment.kind !== 'file' || imageUpload.attachment.kind !== 'image' || pdfUpload.attachment.kind !== 'file' || docxUpload.attachment.kind !== 'file') throw new Error('Klasifikasi lampiran tidak sesuai isi file.');

  const listed = (await api(`/api/v1/maps/${createdMapId}/nodes/${nodeId}/attachments`)).payload;
  if (listed.attachments.length !== 4) throw new Error(`Daftar lampiran tidak lengkap: ${listed.attachments.length}/4.`);

  const range = await api(`/api/v1/attachments/${textUpload.attachment.id}/content`, { headers: { Range: 'bytes=0-7' } });
  if (range.response.status !== 206 || range.response.headers.get('x-content-type-options') !== 'nosniff') {
    throw new Error('Content range atau nosniff lampiran tidak aktif.');
  }

  await api(`/api/v1/maps/${createdMapId}/nodes/${nodeId}/attachments/${imageUpload.attachment.refId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ caption: 'Gambar uji', altText: 'Piksel uji satu kali satu' }),
  });
  await api(`/api/v1/maps/${createdMapId}/nodes/${nodeId}/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com/uat', title: 'Referensi UAT' }),
  });

  const reloaded = (await api(`/api/v1/maps/${createdMapId}`)).payload;
  const reloadedNode = reloaded.nodes.find((node) => node.id === nodeId);
  if (reloadedNode?.attachments?.length !== 4 || reloadedNode?.links?.length !== 1) {
    throw new Error('Referensi lampiran atau tautan tidak bertahan setelah reload.');
  }

  const version = (await api(`/api/v1/maps/${createdMapId}/versions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'UAT lampiran' }),
  })).payload.version;
  const share = (await api('/api/v1/share', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapId: createdMapId, role: 'viewer' }),
  })).payload;
  const anonymousShare = await fetch(`${apiBase}/api/v1/share/${share.token}`);
  const anonymousSharePayload = await anonymousShare.json();
  if (!anonymousShare.ok || anonymousSharePayload.attachments?.length !== 4) throw new Error('Metadata lampiran tidak tersedia pada public share.');
  const anonymousContent = await fetch(`${apiBase}/api/v1/share/${share.token}/attachments/${textUpload.attachment.id}/content`);
  if (!anonymousContent.ok || anonymousContent.headers.get('x-content-type-options') !== 'nosniff') throw new Error('Viewer share tidak dapat membaca lampiran map yang dibagikan.');
  await anonymousContent.arrayBuffer();
  await api(`/api/v1/share/${share.token}/revoke`, { method: 'POST' });
  const revokedContent = await fetch(`${apiBase}/api/v1/share/${share.token}/attachments/${textUpload.attachment.id}/content`);
  if (revokedContent.status !== 404) throw new Error('Lampiran masih dapat dibaca setelah share dicabut.');

  for (const attachment of listed.attachments) {
    await api(`/api/v1/maps/${createdMapId}/nodes/${nodeId}/attachments/${attachment.refId}`, { method: 'DELETE' });
  }
  const emptyAfterDelete = (await api(`/api/v1/maps/${createdMapId}/nodes/${nodeId}/attachments`)).payload;
  if (emptyAfterDelete.attachments.length !== 0) throw new Error('Reference lampiran tidak terhapus sebelum restore versi.');
  await api(`/api/v1/maps/${createdMapId}/versions/${version.id}/restore`, { method: 'POST' });
  const restoredAttachments = (await api(`/api/v1/maps/${createdMapId}/nodes/${nodeId}/attachments`)).payload.attachments;
  if (restoredAttachments.length !== 4) throw new Error('Restore versi tidak memulihkan reference lampiran.');
  for (const attachment of restoredAttachments) {
    await api(`/api/v1/maps/${createdMapId}/nodes/${nodeId}/attachments/${attachment.refId}`, { method: 'DELETE' });
  }
  console.log('Attachment UAT PASS: TXT, PNG, PDF, DOCX, metadata, range, tautan, reload, version restore, public share, revoke, dan cleanup.');
} finally {
  if (createdMapId && cookie) {
    await api(`/api/v1/maps/${createdMapId}`, { method: 'DELETE' }).catch(() => undefined);
  }
  await rm(sandbox, { recursive: true, force: true });
}
