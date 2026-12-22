'use strict';
(async () => {
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  try {
    const info = await (await fetch('/api/public/info')).json();
    $('#org').textContent = info.organisation || 'Service informatique';
    $('#site').insertAdjacentHTML('beforeend', (info.sites || []).map(s => `<option>${esc(s)}</option>`).join(''));
    $('#cat').insertAdjacentHTML('beforeend', (info.categories || []).map(s => `<option>${esc(s)}</option>`).join(''));
    if (!info.actif) { $('#off').classList.remove('hidden'); $('#f').classList.add('hidden'); }
    try { const last = JSON.parse(localStorage.getItem('parcdesk-demande') || '{}'); for (const k of ['nom', 'telephone', 'site', 'poste', 'service']) if (last[k]) $('#f').elements[k].value = last[k]; } catch {}
  } catch { $('#err').textContent = 'Serveur injoignable.'; $('#err').classList.remove('hidden'); }

  $('#f').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, d = Object.fromEntries(new FormData(f).entries());
    const err = $('#err');
    if (!d.nom.trim() || !d.titre.trim()) { err.textContent = 'Indiquez votre nom et l’objet de la demande.'; err.classList.remove('hidden'); return; }
    $('#send').disabled = true;
    try {
      const r = await fetch('/api/public/demande', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ParcDesk': '1' }, body: JSON.stringify(d) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.erreur || 'Envoi impossible');
      try { localStorage.setItem('parcdesk-demande', JSON.stringify({ nom: d.nom, telephone: d.telephone, site: d.site, poste: d.poste, service: d.service })); } catch {}
      $('#num').textContent = data.numero;
      f.classList.add('hidden'); $('#ok').classList.remove('hidden'); err.classList.add('hidden');
    } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
    $('#send').disabled = false;
  };
  $('#again').onclick = () => { $('#f').elements.titre.value = ''; $('#f').elements.description.value = ''; $('#f').elements.categorie.value = ''; $('#ok').classList.add('hidden'); $('#f').classList.remove('hidden'); };
})();
