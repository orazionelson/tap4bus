/* Sostituto minimo di Leaflet per i test: il sandbox delle prove non raggiunge unpkg né le tessere OSM.
   Riproduce solo ciò che index.html usa. Gli indicatori diventano div .m dentro il contenitore della loro mappa,
   con il suggerimento in data-tip; fitBounds e invalidateSize registrano in window.__fit e window.__inv
   la dimensione della mappa al momento della chiamata. Il contenitore ha la classe leaflet-map-pane
   perché le regole CSS di Leaflet (leaflet-sub.css) si applichino come nella pagina vera. */
(() => {
  const ll = a => Array.isArray(a) ? { lat: a[0], lng: a[1] } : a;
  const size = el => el.id + ':' + el.clientWidth + 'x' + el.clientHeight;
  const log = (k, v) => { (window[k] = window[k] || []).push(v) };
  const vector = () => ({ addTo() { return this }, bindTooltip() { return this }, _show() {} });
  const group = () => {
    const s = new Set(); let host = null;
    return {
      addTo(mp) { host = mp && mp._el; return this },
      addLayer(m) { s.add(m); m._show && m._show(true, host) },
      removeLayer(m) { s.delete(m); m._show && m._show(false) },
      hasLayer(m) { return s.has(m) },
      clearLayers() { for (const m of s) m._show && m._show(false); s.clear() },
    };
  };
  window.L = {
    Control: { extend(o) { return function () { this.addTo = function (m) { const el = o.onAdd.call(this, m); el.style.cssText += 'position:absolute;top:10px;right:10px;z-index:500'; m._el.appendChild(el); return this } } } },
    DomUtil: { create(t, c) { const e = document.createElement(t); e.className = c; return e } },
    DomEvent: { disableClickPropagation() {}, on(el, ev, f) { el.addEventListener(ev, f) } },
    map(id) {
      const el = document.getElementById(id);
      el.classList.add('leaflet-map-pane'); el.style.position = 'relative';
      el.style.backgroundImage = 'repeating-linear-gradient(45deg,#e8ecef 0 12px,#dfe5e8 12px 24px)';
      return {
        _el: el, setView() { return this }, panTo() {}, on() {}, getZoom: () => 13,
        getBounds() { return { contains: () => true } },
        fitBounds() { log('__fit', size(el)) },
        invalidateSize() { log('__inv', size(el)) },
      };
    },
    tileLayer() { return { addTo() { return this } } },
    layerGroup: group, divIcon: o => o,
    polyline: vector, circle: vector, circleMarker: vector,
    latLngBounds(p) { return { isValid: () => p.length > 0, pad() { return this } } },
    marker(p, o) {
      const el = document.createElement('div'); el.className = 'm leaflet-marker-icon'; el.style.cssText = 'position:absolute;z-index:400';
      let pos = ll(p);
      const place = () => { el.style.left = (50 + (pos.lng - 10.327) * 2500) + '%'; el.style.top = (50 - (pos.lat - 44.80) * 2500) + '%' };
      place();
      const m = {
        on(e, f) { el.onclick = () => f() },
        bindTooltip(c) { el.dataset.tip = typeof c === 'function' ? '' : c; return this },
        addTo(g) { g.addLayer && g.addLayer(m); return m },
        setLatLng(q) { pos = ll(q); place() }, getLatLng: () => pos,
        setIcon(i) { el.innerHTML = i.html }, setZIndexOffset() {},
        _show(v, host) { if (v) (host || document.getElementById('map')).appendChild(el); else el.remove() },
      };
      m.setIcon(o.icon); return m;
    },
  };
})();
