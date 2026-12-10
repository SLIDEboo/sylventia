'use strict';

const REPO = process.env.REPO || 'SLIDEboo/sylventia';
const BRANCH = process.env.BRANCH || 'main';
const GH_TOKEN = process.env.GITHUB_TOKEN;
const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.GUILD_ID;
const DRY = process.env.DRY_RUN === '1';
const VIEWER_DIR = 'reportes-visor';
const GRACE = 2 * 60 * 60 * 1000;

const gh = (method, path, body) => fetch(`https://api.github.com/repos/${REPO}${path}`, {
  method,
  headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'SylventiaCleanup' },
  body: body ? JSON.stringify(body) : undefined
});

async function ghList(path) {
  const all = [];
  for (let page = 1; ; page++) {
    const res = await gh('GET', `${path}?per_page=100&page=${page}`);
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status} en ${path}`);
    const items = await res.json();
    all.push(...items);
    if (items.length < 100) return all;
  }
}

async function guildChannels() {
  const res = await fetch(`https://discord.com/api/v10/guilds/${GUILD_ID}/channels`, {
    headers: { Authorization: `Bot ${BOT_TOKEN}`, 'User-Agent': 'SylventiaCleanup (actions, 1.0)' }
  });
  if (!res.ok) throw new Error(`Discord HTTP ${res.status}: no se borra nada`);
  const list = await res.json();
  if (!Array.isArray(list) || !list.length) throw new Error('Discord no devolvió canales: no se borra nada');
  return list;
}

const createdAt = (id) => Number((BigInt(id) >> 22n) + 1420070400000n);

function isOrphan(asset, channels) {
  const linked = /^ticket-(\d+)$/.exec(asset.label || '');
  if (linked) return !channels.some((c) => c.id === linked[1]);
  const m = /^(\d{13})-(\d{17,20})-/.exec(asset.name);
  if (!m) return false;
  const uploaded = Number(m[1]);
  if (Date.now() - uploaded < GRACE) return false;
  return !channels.some((c) => c.topic === `ticket:${m[2]}` && createdAt(c.id) <= uploaded + GRACE);
}

async function deleteViewer(assetName) {
  const path = `/contents/${VIEWER_DIR}/${encodeURIComponent(assetName + '.html')}`;
  const res = await gh('GET', `${path}?ref=${BRANCH}`);
  if (res.status === 404) return;
  if (!res.ok) throw new Error(`No se pudo leer el visor: HTTP ${res.status}`);
  const { sha } = await res.json();
  const del = await gh('DELETE', path, { message: `Borrar visor: ${assetName}`, sha, branch: BRANCH });
  if (!del.ok) throw new Error(`No se pudo borrar el visor: HTTP ${del.status}`);
}

(async () => {
  if (!GH_TOKEN || !BOT_TOKEN || !GUILD_ID) throw new Error('Faltan GITHUB_TOKEN, DISCORD_BOT_TOKEN o GUILD_ID');
  const releases = (await ghList('/releases')).filter((r) => /^reportes-\d{4}-\d{2}$/.test(r.tag_name));
  const assets = [];
  for (const r of releases) assets.push(...await ghList(`/releases/${r.id}/assets`));
  const channels = await guildChannels();
  const orphans = assets.filter((a) => isOrphan(a, channels));
  console.log(`${assets.length} archivos, ${orphans.length} sin ticket`);
  for (const a of orphans) {
    console.log(`${DRY ? '[prueba] ' : ''}Borrando ${a.name}`);
    if (DRY) continue;
    await deleteViewer(a.name);
    const res = await gh('DELETE', `/releases/assets/${a.id}`);
    if (!res.ok && res.status !== 404) throw new Error(`No se pudo borrar ${a.name}: HTTP ${res.status}`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
