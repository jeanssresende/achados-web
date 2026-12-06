// Roda em segundo plano (Android WorkManager, a cada ~4 h): procura artigos
// novos nos temas do usuário e mostra uma notificação.
addEventListener("salvarTemas", (resolve, reject, args) => {
  try {
    CapacitorKV.set("temas", JSON.stringify((args && args.temas) || []));
    CapacitorKV.set("ativo", args && args.ativo === false ? "0" : "1");
    resolve();
  } catch (e) { reject(e); }
});

function registrar(tipo, texto, pmid) {
  try {
    const l = JSON.parse((CapacitorKV.get("atividade") || {}).value || "[]");
    l.unshift({ tipo, texto, pmid: pmid || "" });
    CapacitorKV.set("atividade", JSON.stringify(l.slice(0, 50)));
  } catch (e) {}
}
addEventListener("lerAtividade", (resolve) => {
  let itens = [];
  try { itens = JSON.parse((CapacitorKV.get("atividade") || {}).value || "[]"); CapacitorKV.set("atividade", "[]"); } catch (e) {}
  resolve({ itens });
});

addEventListener("salvarPerfil", (resolve, reject, args) => {
  try { CapacitorKV.set("minhas", JSON.stringify((args && args.minhas) || [])); resolve(); } catch (e) { reject(e); }
});

addEventListener("salvarIds", (resolve, reject, args) => {
  try {
    CapacitorKV.set("idsSalvos", JSON.stringify((args && args.pmids) || []));
    CapacitorKV.set("retrConhecidos", JSON.stringify((args && args.conhecidos) || []));
    resolve();
  } catch (e) { reject(e); }
});

async function checarRetratacoes() {
  const ult = +((CapacitorKV.get("ultRetr") || {}).value || 0);
  if (Date.now() - ult < 7 * 864e5) return;
  const ids = JSON.parse((CapacitorKV.get("idsSalvos") || {}).value || "[]");
  if (!ids.length) return;
  const conhecidos = new Set(JSON.parse((CapacitorKV.get("retrConhecidos") || {}).value || "[]"));
  const achados = [];
  for (let i = 0; i < ids.length; i += 150) {
    const term = "(" + ids.slice(i, i + 150).map((p) => p + "[uid]").join(" OR ") + ") AND (Retracted Publication[pt] OR Expression of Concern[pt])";
    const r = await fetch("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=200&tool=lamina-app&term=" + encodeURIComponent(term));
    if (!r.ok) continue;
    const j = await r.json();
    ((j.esearchresult && j.esearchresult.idlist) || []).forEach((p) => { if (!conhecidos.has(p)) achados.push(p); });
  }
  CapacitorKV.set("ultRetr", String(Date.now()));
  if (!achados.length) return;
  achados.forEach((p) => conhecidos.add(p));
  CapacitorKV.set("retrConhecidos", JSON.stringify(Array.from(conhecidos)));
  registrar("retratacao", achados.length + " artigo(s) salvos foram retratados ou estão sob alerta (veja em Salvos)", achados[0]);
  CapacitorNotifications.schedule([{ id: (Math.floor(Date.now() / 1000) + 13) % 2000000000, title: "Alerta de retratação", body: achados.length + " artigo(s) que você salvou foram retratados ou estão sob alerta. Abra o Achados › Salvos.", autoCancel: true }]);
}

async function checarCitacoes() {
  const minhas = JSON.parse((CapacitorKV.get("minhas") || {}).value || "[]");
  if (!minhas.length) return;
  let vistas = JSON.parse((CapacitorKV.get("citantes") || {}).value || "[]");
  const primeira = !vistas.length, conj = new Set(vistas), titulo = {};
  minhas.forEach((m) => (titulo[m.id] = m.t));
  const desde = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
  const novas = [];
  for (let i = 0; i < minhas.length; i += 30) {
    const ids = minhas.slice(i, i + 30).map((m) => m.id).join("|");
    const r = await fetch("https://api.openalex.org/works?per-page=50&select=id,title,referenced_works&filter=cites:" + ids + ",from_created_date:" + desde);
    if (!r.ok) continue;
    const j = await r.json();
    (j.results || []).forEach((w) => {
      const id = String(w.id).split("/").pop();
      if (conj.has(id)) return;
      conj.add(id);
      const alvo = (w.referenced_works || []).map((x) => String(x).split("/").pop()).find((x) => titulo[x]);
      novas.push({ citante: w.title || "Artigo novo", meu: titulo[alvo] || "um dos seus artigos" });
    });
  }
  CapacitorKV.set("citantes", JSON.stringify(Array.from(conj).slice(-1500)));
  if (primeira || !novas.length) return;
  novas.slice(0, 10).forEach((n) => registrar("citacao", "\u201c" + n.meu + "\u201d foi citado em: " + n.citante));
  CapacitorNotifications.schedule([{
    id: (Math.floor(Date.now() / 1000) + 7) % 2000000000,
    title: novas.length === 1 ? "Você foi citado!" : novas.length + " novas citações",
    body: novas.length === 1 ? "\u201c" + novas[0].meu + "\u201d foi citado em: " + novas[0].citante : novas.slice(0, 3).map((n) => n.citante).join(" · "),
    autoCancel: true,
  }]);
}

addEventListener("checarArtigos", async (resolve, reject) => {
  try {
    if ((CapacitorKV.get("ativo") || {}).value === "0") return resolve();
    try { await checarCitacoes(); } catch (e) {}
    try { await checarRetratacoes(); } catch (e) {}
    const temas = JSON.parse((CapacitorKV.get("temas") || {}).value || "[]");
    let vistos = JSON.parse((CapacitorKV.get("vistos") || {}).value || "[]");
    const primeira = !vistos.length;
    const conj = new Set(vistos), novos = [];
    for (const t of temas.slice(0, 15)) {
      const url = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=10&sort=pub_date&datetype=edat&reldate=3&tool=lamina-app&term=" + encodeURIComponent(t.query);
      const r = await fetch(url);
      if (!r.ok) continue;
      const j = await r.json();
      const ids = (j.esearchresult && j.esearchresult.idlist) || [];
      const n = ids.filter((id) => !conj.has(id));
      n.forEach((id) => conj.add(id));
      if (n.length) novos.push({ nome: t.nome, n: n.length });
      await new Promise((ok) => setTimeout(ok, 400));
    }
    vistos = Array.from(conj).slice(-800);
    CapacitorKV.set("vistos", JSON.stringify(vistos));
    if (!primeira && novos.length) {
      registrar("novo", novos.map((x) => x.nome + " (" + x.n + ")").join(" · ") + ": artigos novos nos seus temas");
      const total = novos.reduce((s, x) => s + x.n, 0);
      CapacitorNotifications.schedule([{
        id: Math.floor(Date.now() / 1000) % 2000000000,
        title: total === 1 ? "1 artigo novo no Achados" : total + " artigos novos no Achados",
        body: novos.map((x) => x.nome + " (" + x.n + ")").join(" · "),
        autoCancel: true,
      }]);
    }
    resolve();
  } catch (e) { reject(e); }
});
