window.debugOffset = 0;
window.setDebugTime = (val) => {
    if (val === 'reset') {
        window.debugOffset = 0;
        console.log('Debug time reset to real time.');
        return;
    }
    const target = new Date(val).getTime();
    if (!isNaN(target)) {
        window.debugOffset = target - Date.now();
        console.log(`Debug time set to: ${new Date(target).toLocaleString()}`);
    } else {
        console.log('Usage: setDebugTime("2024-12-24T12:00:00") or setDebugTime("reset")');
    }
};
window.getNow = () => Date.now() + (window.debugOffset || 0);

window.qs = (name, fallback = '') => {
    const baked = window.WIDGET_CONFIG && window.WIDGET_CONFIG[name];
    if (baked !== undefined && baked !== null && baked !== '') return String(baked);
    const value = new URLSearchParams(window.location.search).get(name);
    return (value === null || value === '') ? fallback : value;
};

window.requireParam = (name) => {
    const value = window.qs(name);
    if (!value) {
        document.body.innerHTML = `<div class="missing-param">Missing required parameter: <strong>${name}</strong></div>`;
        throw new Error('Missing required parameter: ' + name);
    }
    return value;
};

(function startWidgetVersionWatch() {
    const idMatch = (location.pathname.replace(/\\/g, '/').split('/').pop() || '')
        .replace(/\.html$/i, '');
    if (!idMatch) return;

    const versionsUrl = new URL('../versions.txt', location.href).href;
    let lastSeen = null;
    let updating = false;

    function parseVersions(text) {
        const map = {};
        for (const line of String(text).split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const m = trimmed.match(/^([a-z0-9._-]+)[=:\s]+(\d+)\s*$/i);
            if (m) map[m[1].toLowerCase()] = Number(m[2]);
        }
        return map;
    }

    function showUpdateAndReload() {
        updating = true;
        const overlay = document.createElement('div');
        overlay.setAttribute('id', 'widget-update-overlay');
        overlay.textContent = 'UPDATE!';
        overlay.style.cssText = [
            'position:fixed',
            'inset:0',
            'z-index:2147483647',
            'background:#6b6b6b',
            'color:#fff',
            'display:flex',
            'align-items:center',
            'justify-content:center',
            'font-family:Arial,Helvetica,sans-serif',
            'font-weight:800',
            'font-size:clamp(22px,9vw,52px)',
            'letter-spacing:0.08em',
            'text-transform:uppercase'
        ].join(';');
        document.documentElement.appendChild(overlay);
        setTimeout(() => {
            const url = new URL(location.href);
            url.searchParams.set('_r', String(Date.now()));
            location.replace(url.href);
        }, 3000);
    }

    async function check() {
        if (updating) return;
        try {
            const res = await fetch(versionsUrl + '?t=' + Date.now(), { cache: 'no-store' });
            if (!res.ok) return;
            const map = parseVersions(await res.text());
            const remote = map[idMatch.toLowerCase()];
            if (remote == null) return;
            if (lastSeen == null) {
                lastSeen = remote;
                return;
            }
            if (remote !== lastSeen) showUpdateAndReload();
        } catch (_) {}
    }

    check();
    setInterval(check, 60000);
}());
