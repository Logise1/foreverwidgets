/**
 * Stream delay color clock.
 * Timebase is always UTC Unix ms (Date.now()). Timezones do not matter.
 *
 * Layout: four edges, clockwise from the top. No corner cells.
 *   C0 top, C1 right (+ right peak), C2 bottom, C3 left (+ left peak).
 * Three 3-bit digits + XOR checksum. Encodes floor(utcMs / HOLD_MS) mod 512.
 * Hold 1000 ms. Uniqueness window ≈ 8.5 min. Place anywhere; ytstats scans 480p.
 */
window.DELAY_WS = 'wss://ytstats.arielcapdevila.com/api/ws/delay';

window.DELAY_PALETTE = [
    { id: 0, hex: '#C62828', rgb: [198, 40, 40] },
    { id: 1, hex: '#2E7D32', rgb: [46, 125, 50] },
    { id: 2, hex: '#1565C0', rgb: [21, 101, 192] },
    { id: 3, hex: '#F9A825', rgb: [249, 168, 37] },
    { id: 4, hex: '#6A1B9A', rgb: [106, 27, 154] },
    { id: 5, hex: '#00838F', rgb: [0, 131, 143] },
    { id: 6, hex: '#EF6C00', rgb: [239, 108, 0] },
    { id: 7, hex: '#AD1457', rgb: [173, 20, 87] }
];

window.DELAY_HOLD_MS = 1000;
window.DELAY_MOD = 512;
window.DELAY_DATA_CELLS = 3;
window.DELAY_CELLS = 4;
window.DELAY_MAX_MS = 300000;

window.delayUtcMs = () => Date.now();

window.delayEncode = (utcMs = delayUtcMs()) => {
    const bucket = Math.floor(utcMs / DELAY_HOLD_MS);
    const code = ((bucket % DELAY_MOD) + DELAY_MOD) % DELAY_MOD;
    const digits = [];
    let n = code;
    for (let i = 0; i < DELAY_DATA_CELLS; i++) {
        digits.push(n & 7);
        n >>= 3;
    }
    const checksum = digits.reduce((a, b) => a ^ b, 0);
    digits.push(checksum);
    return {
        utcMs,
        bucket,
        code,
        digits,
        colors: digits.map((d) => DELAY_PALETTE[d].hex)
    };
};

window.delayNearestDigit = (r, g, b, maxDist = 92) => {
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < DELAY_PALETTE.length; i++) {
        const p = DELAY_PALETTE[i].rgb;
        const d = (r - p[0]) ** 2 + (g - p[1]) ** 2 + (b - p[2]) ** 2;
        if (d < bestD) {
            bestD = d;
            best = i;
        }
    }
    if (bestD > maxDist * maxDist) return null;
    return best;
};

window.delayDecode = (digits, utcMs = delayUtcMs()) => {
    if (!Array.isArray(digits) || digits.length !== DELAY_CELLS) return null;
    if (digits.some((d) => d == null || d < 0 || d > 7)) return null;
    const data = digits.slice(0, DELAY_DATA_CELLS);
    const checksum = digits[DELAY_DATA_CELLS];
    if ((data.reduce((a, b) => a ^ b, 0)) !== checksum) return null;

    let code = 0;
    for (let i = 0; i < DELAY_DATA_CELLS; i++) code |= (data[i] & 7) << (i * 3);

    const nowBucket = Math.floor(utcMs / DELAY_HOLD_MS);
    const base = nowBucket - (nowBucket % DELAY_MOD);
    let encodedBucket = base + code;
    if (encodedBucket > nowBucket) encodedBucket -= DELAY_MOD;
    const delayMs = (nowBucket - encodedBucket) * DELAY_HOLD_MS;
    if (delayMs < 0 || delayMs > DELAY_MAX_MS) return null;
    return {
        delayMs,
        delaySec: delayMs / 1000,
        encodedUnixMs: encodedBucket * DELAY_HOLD_MS,
        readUnixMs: utcMs
    };
};

window.formatDelaySec = (sec) => {
    if (!Number.isFinite(sec) || sec < 0) return '--.--s';
    return `${sec.toFixed(2)}s`;
};

window.connectStreamDelay = (videoId, handlers = {}) => {
    const url = `${window.DELAY_WS}?q=${encodeURIComponent(videoId)}`;
    let socket = null;
    let closed = false;
    let retry = 0;

    function open() {
        if (closed) return;
        socket = new WebSocket(url);
        socket.addEventListener('open', () => {
            retry = 0;
            handlers.onOpen?.(url);
        });
        socket.addEventListener('message', (event) => {
            let data = event.data;
            try { data = JSON.parse(event.data); } catch (_) {
                handlers.onRaw?.(event.data);
                return;
            }
            if (data.type === 'status') handlers.onStatus?.(data);
            else if (data.type === 'delay') handlers.onDelay?.(data);
            else handlers.onEvent?.(data);
        });
        socket.addEventListener('close', () => {
            handlers.onClose?.();
            if (closed) return;
            const wait = Math.min(8000, 1000 * (2 ** retry++));
            setTimeout(open, wait);
        });
        socket.addEventListener('error', () => handlers.onError?.());
    }

    open();
    return () => {
        closed = true;
        try { socket?.close(); } catch (_) {}
    };
};
