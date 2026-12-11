'use strict';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
const uid = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
const cortar = (t, n = 22) => t.length > n ? t.slice(0, n - 1) + '…' : t;
const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 4000);
}

const KEY = 'explorador-musicas:v1';
let db = { songs: [] };
let atual = null;
let editandoLetra = false;

const chave = (artist, title) => norm(artist) + '|' + norm(title);
const songKey = s => chave(s.artist, s.title);
const artistKey = s => 'r:' + norm(s.artist);
const albumKey = s => s.album ? 'a:' + norm(s.artist) + '|' + norm(s.album) : null;

function limparMusica(x) {
  return {
    id: String(x.id || uid()), artist: String(x.artist).trim(), title: String(x.title).trim(),
    album: String(x.album || '').trim(), year: String(x.year || '').trim(),
    art: /^https?:\/\//.test(x.art || '') ? x.art : '',
    lyrics: String(x.lyrics || ''), notes: String(x.notes || ''),
    excerpts: (Array.isArray(x.excerpts) ? x.excerpts : []).filter(e => e && e.text).map(e => ({ text: String(e.text), note: String(e.note || '') })),
    added: Number(x.added) || Date.now()
  };
}

function lerLocal() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && Array.isArray(d.songs)) return d.songs.filter(s => s && s.artist && s.title).map(limparMusica);
  } catch {}
  return [];
}
function salvarLocal() {
  try {
    const json = JSON.stringify(db);
    localStorage.setItem(KEY, json);
    if (json.length > 4e6 && !salvarLocal.avisou) {
      salvarLocal.avisou = true;
      toast('A biblioteca está perto do limite do navegador. Exporte uma cópia para não perder dados.');
    }
  } catch { toast('Não foi possível salvar no navegador. Exporte uma cópia da biblioteca.'); }
}

// Armazenamento principal: IndexedDB (sem o limite de ~5 MB do localStorage e com gravação por música).
// Se o IndexedDB não estiver disponível, cai para o localStorage.
const BD = { nome: 'explorador-musicas', loja: 'songs', conn: null };
function abrirBD() {
  return new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('indexedDB indisponível'));
    const r = indexedDB.open(BD.nome, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(BD.loja, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('bloqueado'));
  });
}
function tx(modo, fn) {
  return new Promise((res, rej) => {
    const t = BD.conn.transaction(BD.loja, modo);
    const req = fn(t.objectStore(BD.loja));
    t.oncomplete = () => res(req && req.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
async function carregar() {
  try { BD.conn = await abrirBD(); } catch { BD.conn = null; }
  if (BD.conn) {
    try {
      let lista = await tx('readonly', st => st.getAll());
      const flag = KEY + ':migrado';
      if (!lista.length && !localStorage.getItem(flag)) {
        const antigas = lerLocal();
        if (antigas.length) { await tx('readwrite', st => { antigas.forEach(x => st.put(x)); }); lista = antigas; }
        try { localStorage.setItem(flag, '1'); } catch {}
      }
      db.songs = lista.filter(x => x && x.artist && x.title).map(limparMusica);
      navigator.storage?.estimate?.().then(e => {
        if (e && e.quota && e.usage / e.quota > 0.8) toast('O armazenamento do navegador está quase cheio. Exporte uma cópia da biblioteca.');
      }).catch(() => {});
      return;
    } catch { BD.conn = null; }
  }
  db.songs = lerLocal();
}
// salvar(música, ...) grava só essas músicas; salvar() sem argumentos grava a biblioteca inteira.
function salvar(...songs) {
  if (!BD.conn) return salvarLocal();
  const lista = songs.length ? songs : db.songs;
  tx('readwrite', st => { lista.forEach(x => st.put(x)); })
    .catch(() => toast('Não foi possível salvar no navegador. Exporte uma cópia da biblioteca.'));
}
function apagarDoBanco(id) {
  if (!BD.conn) return salvarLocal();
  tx('readwrite', st => { st.delete(id); }).catch(() => toast('Não foi possível salvar no navegador.'));
}

async function getJSON(url, ms = 12000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
const limparLetra = t => t.replace(/\r/g, '').replace(/^Paroles de la chanson[^\n]*\n+/i, '').replace(/\n{3,}/g, '\n\n').trim();

async function buscarLetra(artist, title) {
  const d = await getJSON(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`, 15000);
  return limparLetra(d.lyrics || '');
}
async function buscarAlbum(artist, title) {
  const nt = norm(title), na = norm(artist);
  try {
    const d = await getJSON(`https://itunes.apple.com/search?media=music&entity=song&limit=10&term=${encodeURIComponent(artist + ' ' + title)}`);
    const hit = d.results.find(r => norm(r.trackName).includes(nt) && norm(r.artistName).includes(na));
    if (hit) return {
      album: hit.collectionName.replace(/ - Single$/i, ''),
      year: (hit.releaseDate || '').slice(0, 4),
      art: (hit.artworkUrl100 || '').replace('100x100', '300x300')
    };
  } catch {}
  try {
    const q = `recording:"${title.replace(/"/g, '')}" AND artist:"${artist.replace(/"/g, '')}"`;
    const d = await getJSON(`https://musicbrainz.org/ws/2/recording/?fmt=json&limit=5&query=${encodeURIComponent(q)}`);
    const rel = (d.recordings || []).flatMap(r => r.releases || []).find(r => r.title);
    if (rel) return { album: rel.title, year: (rel.date || '').slice(0, 4), art: '' };
  } catch {}
  return {};
}

async function adicionarLote(texto) {
  const ok = $('#f-ok'), status = $('#f-status');
  const itens = texto.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const i = l.indexOf(' - ');
    return i > 0 ? { artist: l.slice(0, i).trim(), title: l.slice(i + 3).trim() } : null;
  });
  if (itens.some(x => !x || !x.artist || !x.title)) {
    status.textContent = 'Use o formato "Artista - Título", uma música por linha.'; return;
  }
  const vistos = new Set(db.songs.map(songKey)), fila = [];
  for (const it of itens) { const k = chave(it.artist, it.title); if (!vistos.has(k)) { vistos.add(k); fila.push(it); } }
  if (!fila.length) { status.textContent = 'Todas essas músicas já estão na biblioteca.'; return; }

  const total = fila.length;
  let feitas = 0, semLetra = 0;
  const novas = [];
  ok.disabled = true;
  status.textContent = `Adicionando 0 de ${total}…`;
  const trabalhador = async () => {
    while (fila.length) {
      const it = fila.shift();
      const [lyrics, meta] = await Promise.all([buscarLetra(it.artist, it.title).catch(() => ''), buscarAlbum(it.artist, it.title).catch(() => ({}))]);
      const nova = limparMusica({ ...it, lyrics, album: meta.album, year: meta.year, art: meta.art });
      db.songs.push(nova); novas.push(nova);
      if (!lyrics) semLetra++;
      status.textContent = `Adicionando ${++feitas} de ${total}…`;
    }
  };
  try { await Promise.all([trabalhador(), trabalhador(), trabalhador()]); }
  finally { salvar(...novas); ok.disabled = false; }
  $('#dlg').close(); $('#busca').value = ''; render();
  toast(`${total} música(s) adicionada(s)` + (semLetra ? `, ${semLetra} sem letra encontrada.` : '.'));
}
async function adicionar() {
  const ok = $('#f-ok'), status = $('#f-status');
  if (ok.disabled) return;
  const lote = $('#f-lote').value.trim();
  if (lote) return adicionarLote(lote);
  const artist = $('#f-artista').value.trim(), title = $('#f-titulo').value.trim();
  if (!artist || !title) { status.textContent = 'Preencha o artista e o título.'; return; }
  const dup = db.songs.find(s => songKey(s) === chave(artist, title));
  if (dup) { $('#dlg').close(); abrirMusica(dup.id); return toast('Essa música já estava na biblioteca.'); }

  ok.disabled = true;
  status.textContent = 'Buscando letra e álbum…';
  try {
    const [lyrics, meta] = await Promise.all([buscarLetra(artist, title).catch(() => ''), buscarAlbum(artist, title)]);
    const song = limparMusica({
      artist, title, lyrics,
      album: $('#f-album').value.trim() || meta.album,
      year: $('#f-ano').value.trim() || meta.year,
      art: meta.art
    });
    db.songs.push(song); salvar(song);
    $('#dlg').close();
    $('#busca').value = ''; render(); abrirMusica(song.id);
    toast(lyrics ? 'Música adicionada.' : 'Música adicionada, mas a letra não foi encontrada. Você pode colar a letra manualmente.');
  } catch (err) {
    status.textContent = 'Não foi possível adicionar: ' + err.message;
  } finally { ok.disabled = false; }
}
async function atualizarDados(s) {
  toast('Buscando dados…');
  const [lyrics, meta] = await Promise.all([s.lyrics || buscarLetra(s.artist, s.title).catch(() => ''), buscarAlbum(s.artist, s.title)]);
  s.lyrics = lyrics || s.lyrics;
  s.album = s.album || meta.album || ''; s.year = s.year || meta.year || ''; s.art = s.art || meta.art || '';
  salvar(s); render();
  if (atual?.id === s.id) renderDetalhe();
  toast('Busca concluída.');
}
function remover(id) {
  db.songs = db.songs.filter(s => s.id !== id); cache.delete(id); indiceBusca.delete(id);
  apagarDoBanco(id); fechar(); render(); toast('Música removida.');
}

const STOP = new Set(`
a o as os um uma uns umas de do da dos das em no na nos nas num numa por para pra pro pelo pela pelos pelas com sem sob sobre entre ate até ao aos à às
e ou mas que se como quando onde porque pois porém então já ainda também só mais menos muito muita muitos muitas pouco tão tanto tanta isso isto aquilo
esse essa esses essas este esta estes estas aquele aquela aqueles aquelas eu tu ele ela nós vós eles elas me te lhe lhes meu minha meus minhas teu tua
teus tuas seu sua seus suas nosso nossa nossos nossas dele dela deles delas você voce vocês voces ser sou és é somos são era eram foi foram fui seja
ter tenho tem temos têm tinha tive estar estou está estamos estão estava estive vai vou vamos vão ia ir fazer faz fiz há hei havia ver vejo ve
pode posso podia quer quero queria deve dever cá lá aqui ali aí ai nem nada tudo todo toda todos todas outro outra outros outras mesmo mesma cada
qualquer algum alguma alguns algumas ninguém sempre nunca agora hoje ontem depois antes sim não nao né ne tá ta tô to
the an and or but if then than so as of at by for from in into on onto to up down out off over under with without about above below between through
during before after again further once here there when where why how all any both each few more most other some such no nor not only own same too
very can will just don should now i me my myself we our ours ourselves you your yours yourself yourselves he him his himself she her hers herself it
its itself they them their theirs themselves what which who whom this that these those am is are was were be been being have has had having do does
did doing would could ought i'm you're he's she's it's we're they're i've you've we've they've i'd you'd he'd she'd we'd they'd i'll you'll he'll
she'll we'll they'll isn't aren't wasn't weren't hasn't haven't hadn't doesn't don't didn't won't wouldn't shan't shouldn't can't cannot couldn't
mustn't let's that's who's what's here's there's gonna wanna gotta ain't cause 'cause til till got get gets know say said see go going come make let take one
yeah yea oh ooh ooo oooh uh uuh ah aah hey whoa woah la na nah mmm hmm ha ayy ay`.split(/\s+/).filter(Boolean));

function palavras(linha) {
  const ws = linha.toLowerCase().replace(/’/g, "'").match(/\p{L}+(?:'\p{L}+)*/gu) || [];
  return ws.filter(w => w.length >= 3 && !STOP.has(w));
}

const cache = new Map();
function analisar(s) {
  const c = cache.get(s.id);
  if (c && c.src === s.lyrics) return c;
  const freq = new Map(), pares = new Map();
  for (const linha of s.lyrics.split('\n')) {
    const todas = palavras(linha);
    todas.forEach(w => freq.set(w, (freq.get(w) || 0) + 1));
    const unicas = [...new Set(todas)];
    for (let i = 0; i < unicas.length; i++)
      for (let j = i + 1; j < unicas.length; j++) {
        const k = [unicas[i], unicas[j]].sort().join('\t');
        pares.set(k, (pares.get(k) || 0) + 1);
      }
  }
  const top = [...freq].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const r = { src: s.lyrics, freq, pares, top, top40: new Set(top.slice(0, 40).map(t => t[0])) };
  cache.set(s.id, r);
  return r;
}

function dadosPalavras(s) {
  const a = analisar(s), top = a.top.slice(0, 28), set = new Set(top.map(t => t[0]));
  const nodes = top.map(([w, n]) => ({ id: 'w:' + w, label: w, type: 'word', n }));
  const links = [];
  for (const [k, v] of a.pares) {
    const [x, y] = k.split('\t');
    if (set.has(x) && set.has(y)) links.push({ source: 'w:' + x, target: 'w:' + y, value: v });
  }
  links.sort((p, q) => q.value - p.value).length = Math.min(links.length, 90);

  const comuns = db.songs.filter(o => o.id !== s.id).map(o => {
    const outras = analisar(o).top40;
    return { song: o, shared: top.map(t => t[0]).filter(w => outras.has(w)) };
  }).filter(x => x.shared.length).sort((p, q) => q.shared.length - p.shared.length);

  for (const { song, shared } of comuns.slice(0, 8)) {
    nodes.push({ id: 's:' + song.id, label: song.title, type: 'song', n: shared.length });
    shared.forEach(w => links.push({ source: 's:' + song.id, target: 'w:' + w, value: 1, faint: true }));
  }
  return { nodes, links, comuns };
}

function dadosGrafo(songs, agregado = false) {
  const nodes = new Map(), links = [], vistos = new Set();
  const no = (id, label, type) => {
    if (!nodes.has(id)) nodes.set(id, { id, label, type, n: 0 });
    nodes.get(id).n++;
  };
  const lig = (a, b) => { if (!vistos.has(a + '>' + b)) { vistos.add(a + '>' + b); links.push({ source: a, target: b, value: 1 }); } };
  for (const s of songs) {
    const sid = 's:' + s.id, rid = artistKey(s), aid = albumKey(s);
    no(rid, s.artist, 'artist');
    if (agregado) { if (aid) { no(aid, s.album, 'album'); lig(aid, rid); } continue; }
    no(sid, s.title, 'song');
    if (aid) { no(aid, s.album, 'album'); lig(sid, aid); lig(aid, rid); } else lig(sid, rid);
  }
  return { nodes: [...nodes.values()], links };
}

function desenharGrafo(svgEl, nodes, links, { onClick, clicavel = () => true, raio }) {
  svgEl.__sim?.stop();
  const svg = d3.select(svgEl);
  svg.selectAll('*').remove();
  const w = svgEl.clientWidth || 600, h = svgEl.clientHeight || 400;
  svg.attr('viewBox', [0, 0, w, h]);
  const g = svg.append('g');
  const grande = nodes.length > 120;
  let rotulos = null;
  svg.call(d3.zoom().scaleExtent([0.2, 6]).on('zoom', e => {
    g.attr('transform', e.transform);
    if (grande && rotulos) rotulos.style('display', d => d.type !== 'song' || e.transform.k > 1.4 ? null : 'none');
  }));

  const link = g.append('g').selectAll('line').data(links).join('line')
    .attr('class', d => 'link' + (d.faint ? ' faint' : ''))
    .attr('stroke-width', d => Math.min(1 + Math.sqrt(d.value || 1) * 0.6, 4));

  const node = g.append('g').selectAll('g').data(nodes).join('g')
    .attr('class', d => 'node n-' + d.type)
    .attr('tabindex', d => clicavel(d) ? 0 : null)
    .style('cursor', d => clicavel(d) ? 'pointer' : 'grab')
    .on('click', (e, d) => { if (clicavel(d)) onClick(d); })
    .on('keydown', (e, d) => { if (e.key === 'Enter' && clicavel(d)) onClick(d); });
  node.append('circle').attr('r', raio);
  rotulos = node.append('text').text(d => cortar(d.label)).attr('text-anchor', 'middle').attr('dy', d => raio(d) + 12);
  if (grande) rotulos.style('display', d => d.type === 'song' ? 'none' : null);
  node.append('title').text(d => d.label);

  node.on('mouseenter', (e, d) => {
    const viz = new Set([d.id]);
    links.forEach(l => { if (l.source.id === d.id) viz.add(l.target.id); if (l.target.id === d.id) viz.add(l.source.id); });
    node.classed('dim', n => !viz.has(n.id));
    link.classed('dim', l => l.source.id !== d.id && l.target.id !== d.id);
  }).on('mouseleave', () => { node.classed('dim', false); link.classed('dim', false); });

  const sim = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).id(d => d.id).distance(d => d.faint ? 80 : 60).strength(0.6))
    .force('charge', d3.forceManyBody().strength(grande ? -90 : -170).distanceMax(grande ? 300 : Infinity))
    .force('center', d3.forceCenter(w / 2, h / 2))
    .force('x', d3.forceX(w / 2).strength(0.04))
    .force('y', d3.forceY(h / 2).strength(0.04))
    .force('collide', d3.forceCollide().radius(d => raio(d) + (grande ? 4 : 12)))
    .alphaDecay(grande ? 0.05 : 0.0228)
    .on('tick', () => {
      link.attr('x1', d => d.source.x).attr('y1', d => d.source.y).attr('x2', d => d.target.x).attr('y2', d => d.target.y);
      node.attr('transform', d => `translate(${d.x},${d.y})`);
    });
  svgEl.__sim = sim;

  node.call(d3.drag()
    .on('start', (e, d) => { if (!e.active) sim.alphaTarget(0.3).restart(); d.fx = d.x; d.fy = d.y; })
    .on('drag', (e, d) => { d.fx = e.x; d.fy = e.y; })
    .on('end', (e, d) => { if (!e.active) sim.alphaTarget(0); d.fx = null; d.fy = null; }));
}
const raioPrincipal = d => d.type === 'artist' ? 12 + Math.sqrt(d.n) * 3 : d.type === 'album' ? 9 + Math.sqrt(d.n) * 2 : 7;
const raioPalavra = d => d.type === 'song' ? 7 : 5 + Math.sqrt(d.n) * 2.2;

const indiceBusca = new Map();
function textoBusca(s) {
  const src = [s.title, s.artist, s.album, s.lyrics, s.notes].join('\u0001');
  const c = indiceBusca.get(s.id);
  if (c && c.src === src) return c.texto;
  const texto = norm(src);
  indiceBusca.set(s.id, { src, texto });
  return texto;
}
function filtradas() {
  const q = norm($('#busca').value);
  if (!q) return db.songs;
  return db.songs.filter(s => textoBusca(s).includes(q));
}
const PAGINA = 200;
const LIMITE_GRAFO = 400;
let limiteLista = PAGINA;
function renderLista(songs) {
  $('#contagem').textContent = db.songs.length ? `${songs.length} de ${db.songs.length} músicas` : '';
  const ordenadas = [...songs].sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
  const resto = ordenadas.length - limiteLista;
  $('#lista').innerHTML = ordenadas.slice(0, limiteLista)
    .map(s => `<li><button class="item" data-song="${esc(s.id)}">
      <span class="capa">${s.art ? `<img src="${esc(s.art)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>
      <span class="txt"><strong>${esc(s.title)}</strong><span>${esc(s.artist)}${s.album ? ' · ' + esc(s.album) : ''}</span></span></button></li>`)
    .join('') + (resto > 0 ? `<li><button class="btn" data-mais>Mostrar mais (${resto})</button></li>` : '');
}
let pronto = false;
function render() {
  if (!pronto) return;
  const songs = filtradas(), svg = $('#grafo'), vazio = $('#vazio');
  renderLista(songs);
  if (typeof d3 === 'undefined') {
    vazio.hidden = false;
    vazio.innerHTML = '<div><h2>Não consegui carregar o D3</h2><p>O grafo precisa de internet para baixar a biblioteca. A lista, as letras e as anotações continuam funcionando.</p></div>';
    return;
  }
  vazio.hidden = songs.length > 0;
  if (!songs.length) {
    svg.__sim?.stop(); svg.replaceChildren();
    vazio.innerHTML = db.songs.length
      ? '<div><svg class="logo grande" aria-hidden="true"><use href="#logo"/></svg><h2>Nenhum resultado</h2><p>Tente outro termo de busca.</p></div>'
      : '<div><svg class="logo grande" aria-hidden="true"><use href="#logo"/></svg><h2>Comece pela primeira música</h2><p>Adicione músicas para ver como artistas, álbuns e palavras se conectam.</p><button class="btn primary" id="vazio-add">Adicionar música</button></div>';
    return;
  }
  const agregado = songs.length > LIMITE_GRAFO;
  if (agregado && !render.avisouAgregado) {
    render.avisouAgregado = true;
    toast('Biblioteca grande: o grafo mostra só artistas e álbuns. Use a busca para ver as músicas.');
  }
  const { nodes, links } = dadosGrafo(songs, agregado);
  desenharGrafo(svg, nodes, links, {
    raio: raioPrincipal,
    onClick: d => d.type === 'song' ? abrirMusica(d.id.slice(2)) : abrirGrupo(d.id)
  });
}

function abrirMusica(id) { atual = { kind: 'song', id }; editandoLetra = false; abrirGaveta(); }
function abrirGrupo(key) { atual = { kind: 'group', key }; abrirGaveta(); }
function abrirGaveta() { $('#drawer').hidden = false; renderDetalhe(); $('#drawer').scrollTop = 0; }
function fechar() { $('#drawer').hidden = true; atual = null; }
function renderDetalhe() {
  if (!atual) return;
  if (atual.kind === 'group') return renderGrupo(atual.key);
  const s = db.songs.find(x => x.id === atual.id);
  s ? renderMusica(s) : fechar();
}

function renderGrupo(key) {
  const ehArtista = key.startsWith('r:');
  const songs = db.songs.filter(s => ehArtista ? artistKey(s) === key : albumKey(s) === key);
  if (!songs.length) return fechar();
  const s0 = songs[0];
  const albuns = ehArtista ? [...new Set(songs.map(albumKey).filter(Boolean))] : [];
  $('#detalhe').innerHTML = `
    <div class="d-head"><div>
      <p class="muted">${ehArtista ? 'Artista' : 'Álbum'}</p>
      <h2>${esc(ehArtista ? s0.artist : s0.album)}</h2>
      <p class="muted">${ehArtista ? '' : `<button class="link-btn" data-go="${esc(artistKey(s0))}">${esc(s0.artist)}</button>${s0.year ? ' · ' + esc(s0.year) : ''}`}</p>
    </div><button class="fechar" data-fechar aria-label="Fechar">×</button></div>
    ${albuns.length ? `<section class="sec"><h3>Álbuns</h3><ul class="comum">${albuns.map(k => {
      const a = songs.find(s => albumKey(s) === k);
      return `<li><button class="link-btn" data-go="${esc(k)}">${esc(a.album)}</button></li>`;
    }).join('')}</ul></section>` : ''}
    <section class="sec"><h3>Músicas (${songs.length})</h3><ul class="comum">
      ${songs.map(s => `<li><button class="link-btn" data-song="${esc(s.id)}">${esc(s.title)}</button></li>`).join('')}
    </ul></section>`;
}

const letraHtml = s => {
  const faixas = s.excerpts.map(x => { const i = s.lyrics.indexOf(x.text); return i < 0 ? null : [i, i + x.text.length]; })
    .filter(Boolean).sort((a, b) => a[0] - b[0]);
  let out = '', pos = 0;
  for (const [a, b] of faixas) {
    if (a < pos) continue;
    out += esc(s.lyrics.slice(pos, a)) + '<mark>' + esc(s.lyrics.slice(a, b)) + '</mark>';
    pos = b;
  }
  return out + esc(s.lyrics.slice(pos));
};

function renderMusica(s) {
  const a = analisar(s), { nodes, links, comuns } = dadosPalavras(s);
  const max = a.top[0]?.[1] || 1, tem = s.lyrics.trim().length > 0;
  const modoEdicao = editandoLetra || !tem;

  $('#detalhe').innerHTML = `
    <div class="d-head">
      ${s.art ? `<img class="art" src="${esc(s.art)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <div>
        <h2>${esc(s.title)}</h2>
        <p class="muted"><button class="link-btn" data-go="${esc(artistKey(s))}">${esc(s.artist)}</button>${s.album ? ` · <button class="link-btn" data-go="${esc(albumKey(s))}">${esc(s.album)}</button>` : ''}${s.year ? ' · ' + esc(s.year) : ''}</p>
      </div>
      <button class="fechar" data-fechar aria-label="Fechar">×</button>
    </div>
    <div class="d-acoes">
      <button class="btn" id="atualizar">Buscar letra e álbum de novo</button>
      <button class="btn danger" id="remover">Remover</button>
    </div>

    <section class="sec"><h3>Letra</h3>
      ${modoEdicao ? `
        <textarea id="letra-edit" rows="10" placeholder="${tem ? '' : 'Letra não encontrada. Cole a letra aqui.'}">${esc(s.lyrics)}</textarea>
        <div class="ferramentas"><button class="btn primary" id="salvar-letra">Salvar letra</button>${tem ? '<button class="btn" id="cancelar-letra">Cancelar</button>' : ''}</div>
      ` : `
        <div class="ferramentas">
          <button class="btn" id="anotar" disabled>Anotar trecho selecionado</button>
          <button class="btn" id="editar-letra">Editar letra</button>
        </div>
        <div id="letra" class="letra">${letraHtml(s)}</div>
      `}
    </section>

    <section class="sec"><h3>Palavras mais frequentes</h3>
      ${tem && a.top.length ? `<ul class="barras">${a.top.slice(0, 15).map(([w, n]) =>
        `<li><span class="w">${esc(w)}</span><span class="b"><i style="width:${n / max * 100}%"></i></span><span class="n">${n}</span></li>`).join('')}</ul>`
        : '<p class="muted">Sem letra para analisar.</p>'}
    </section>

    <section class="sec"><h3>Relações entre palavras</h3>
      <p class="muted">Palavras ligadas aparecem juntas na mesma linha. Pontos azuis são outras músicas que usam essas palavras.</p>
      ${nodes.length ? '<svg id="grafo-palavras" role="img" aria-label="Grafo de palavras"></svg>' : '<p class="muted">Sem letra para analisar.</p>'}
    </section>

    <section class="sec"><h3>Músicas com palavras em comum</h3>
      ${comuns.length ? `<ul class="comum">${comuns.slice(0, 10).map(({ song, shared }) => `<li>
        <span><button class="link-btn" data-song="${esc(song.id)}">${esc(song.title)}</button> <span class="muted">${esc(song.artist)}</span></span>
        <span class="chips">${shared.slice(0, 8).map(w => `<span>${esc(w)}</span>`).join('')}${shared.length > 8 ? `<span>+${shared.length - 8}</span>` : ''}</span>
      </li>`).join('')}</ul>` : '<p class="muted">Nenhuma outra música compartilha as palavras principais desta.</p>'}
    </section>

    <section class="sec"><h3>Anotações</h3>
      <textarea id="notas" rows="5" placeholder="Escreva suas anotações sobre esta música…">${esc(s.notes)}</textarea>
      <span class="status" id="status">Salvo automaticamente</span>
      ${s.excerpts.length ? `<h3>Trechos anotados</h3><ul class="sec">${s.excerpts.map((x, i) => `
        <li class="trecho"><blockquote>${esc(x.text)}</blockquote>
          <textarea data-nota="${i}" placeholder="Anotação sobre este trecho…">${esc(x.note)}</textarea>
          <button class="btn" data-del="${i}">Remover trecho</button></li>`).join('')}</ul>` : ''}
    </section>`;

  ligarMusica(s);
  if (nodes.length && typeof d3 !== 'undefined') desenharGrafo($('#grafo-palavras'), nodes, links, {
    raio: raioPalavra, clicavel: d => d.type === 'song', onClick: d => abrirMusica(d.id.slice(2))
  });
}

const pendentes = new Set();
function descarregar() {
  if (!pendentes.size) return;
  const lista = [...pendentes]; pendentes.clear();
  salvar(...lista);
  const st = $('#status'); if (st) st.textContent = 'Salvo automaticamente';
}
const salvarDepois = debounce(descarregar, 400);
function marcarPendente(s) { pendentes.add(s); const st = $('#status'); if (st) st.textContent = 'Salvando…'; salvarDepois(); }
function trechoSelecionado() {
  const sel = getSelection(), box = $('#letra');
  if (!box || !sel.rangeCount || sel.isCollapsed || !box.contains(sel.getRangeAt(0).commonAncestorContainer)) return '';
  return sel.toString().trim();
}
function ligarMusica(s) {
  $('#atualizar').onclick = () => atualizarDados(s);
  $('#remover').onclick = e => {
    const b = e.currentTarget;
    if (!b.dataset.ok) {
      b.dataset.ok = 1; b.textContent = 'Clique de novo para remover';
      setTimeout(() => { if (b.isConnected) { delete b.dataset.ok; b.textContent = 'Remover'; } }, 3000);
      return;
    }
    remover(s.id);
  };

  $('#notas').oninput = e => { s.notes = e.target.value; marcarPendente(s); };
  document.querySelectorAll('[data-nota]').forEach(t => t.oninput = () => { s.excerpts[t.dataset.nota].note = t.value; marcarPendente(s); });
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { s.excerpts.splice(b.dataset.del, 1); salvar(s); renderMusica(s); });

  if ($('#editar-letra')) $('#editar-letra').onclick = () => { editandoLetra = true; renderMusica(s); };
  if ($('#cancelar-letra')) $('#cancelar-letra').onclick = () => { editandoLetra = false; renderMusica(s); };
  if ($('#salvar-letra')) $('#salvar-letra').onclick = () => {
    s.lyrics = limparLetra($('#letra-edit').value); editandoLetra = false;
    salvar(s); render(); renderMusica(s);
  };
  if ($('#anotar')) {
    $('#anotar').onmousedown = e => e.preventDefault();
    $('#anotar').onclick = () => {
      const t = trechoSelecionado();
      if (!t) return;
      if (!s.lyrics.includes(t)) return toast('Não consegui localizar esse trecho. Selecione de novo.');
      if (s.excerpts.some(x => x.text === t)) return toast('Esse trecho já tem anotação.');
      s.excerpts.push({ text: t, note: '' }); salvar(s); renderMusica(s);
      [...document.querySelectorAll('[data-nota]')].pop()?.focus();
    };
  }
}
document.addEventListener('selectionchange', () => { const b = $('#anotar'); if (b) b.disabled = !trechoSelecionado(); });

$('#detalhe').addEventListener('click', e => {
  const b = e.target.closest('[data-song],[data-go],[data-fechar]');
  if (!b) return;
  if (b.dataset.fechar !== undefined) fechar();
  else if (b.dataset.song) abrirMusica(b.dataset.song);
  else abrirGrupo(b.dataset.go);
});
$('#lista').addEventListener('click', e => {
  if (e.target.closest('[data-mais]')) { limiteLista += PAGINA; return renderLista(filtradas()); }
  const b = e.target.closest('[data-song]'); if (b) abrirMusica(b.dataset.song);
});
$('#vazio').addEventListener('click', e => { if (e.target.id === 'vazio-add') $('#btn-add').click(); });

function exportar() {
  const blob = new Blob([JSON.stringify({ versao: 1, exportado: new Date().toISOString(), songs: db.songs }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'explorador-musicas.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function importar(file) {
  try {
    const d = JSON.parse(await file.text()), lista = Array.isArray(d) ? d : d.songs;
    if (!Array.isArray(lista)) throw new Error('formato');
    let n = 0;
    for (const x of lista) {
      if (!x || !x.artist || !x.title) continue;
      const s = limparMusica(x), i = db.songs.findIndex(o => songKey(o) === songKey(s));
      if (i >= 0) db.songs[i] = { ...s, id: db.songs[i].id }; else db.songs.push(s);
      n++;
    }
    salvar(); render(); toast(`${n} música(s) importada(s).`);
  } catch { toast('Arquivo inválido. Use um JSON exportado por esta página.'); }
}
function alternarTema() {
  const atualTema = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const novo = atualTema === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = novo;
  try { localStorage.setItem('explorador-musicas:tema', novo); } catch {}
}

$('#btn-add').onclick = () => { $('#form-add').reset(); $('#f-status').textContent = ''; $('#dlg').showModal(); $('#f-artista').focus(); };
$('#f-cancelar').onclick = () => $('#dlg').close();

$('#form-add').onsubmit = e => e.preventDefault();
$('#f-ok').onclick = adicionar;
$('#form-add').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); adicionar(); }
});
$('#busca').oninput = debounce(() => { limiteLista = PAGINA; render(); }, 200);
$('#btn-exp').onclick = exportar;
$('#btn-imp').onclick = () => $('#arquivo').click();
$('#arquivo').onchange = e => { if (e.target.files[0]) importar(e.target.files[0]); e.target.value = ''; };
$('#btn-tema').onclick = alternarTema;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#dlg').open) fechar(); });
addEventListener('pagehide', descarregar);
let larguraAnterior = innerWidth;
addEventListener('resize', debounce(() => { if (innerWidth !== larguraAnterior) { larguraAnterior = innerWidth; render(); } }, 250));

try { const t = localStorage.getItem('explorador-musicas:tema'); if (t) document.documentElement.dataset.theme = t; } catch {}
carregar().then(() => { pronto = true; render(); });
