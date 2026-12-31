# ytstats WebSocket: Stream Delay

Copia este documento al repo de **ytstats**. El widget de OBS se conecta igual que el chat:

```
wss://ytstats.arielcapdevila.com/api/ws/chat?q=<VIDEO_ID>
wss://ytstats.arielcapdevila.com/api/ws/delay?q=<VIDEO_ID>
```

Mismo host, mismo `q` (YouTube video id). Un solo overlay: el ticket de delay. El **borde estilizado** (y los picos laterales) pinta el timestamp UTC; el centro muestra `12.37s`.

---

## Qué hay que construir

1. El streamer pone **un** Browser Source: `widgets/stream-delay.html?videoId=...` **donde quiera** en el canvas (no hay esquina fija).
2. ytstats abre el live en **480p** y **busca el ticket en todo el frame**.
3. Lee los **4 bordes** del ticket (arriba, derecha, abajo, izquierda), decodifica UTC, resta `Date.now()` (UTC).
4. Emite `{ "type": "delay", "delay": 12.37 }` por el WebSocket. El mismo widget pinta `12.37s`.

Zonas horarias: **no se usan**. Nunca hora local. Solo **Unix ms UTC** (`Date.now()` / `time.time()*1000`). GMT y UTC coinciden aquí. Sincroniza NTP en el PC del streamer y en el servidor.

---

## WebSocket

```
GET wss://ytstats.arielcapdevila.com/api/ws/delay?q=<VIDEO_ID>
```

Una conexión por cliente. Varios clientes de un mismo `q` comparten **un** worker de captura.

### Cliente → servidor

Nada. Solo abrir el socket.

### Servidor → cliente

**Estado**

```json
{ "type": "status", "state": "connecting", "detail": "Opening 480p" }
{ "type": "status", "state": "watching", "detail": "Scanning for ticket" }
{ "type": "status", "state": "locked", "detail": "Ticket lock" }
{ "type": "status", "state": "error", "detail": "Stream offline" }
```

`state`: `connecting` | `watching` | `locked` | `error`

**Delay**

```json
{
  "type": "delay",
  "delay": 12.37,
  "unit": "s",
  "unixMs": 1767130000120,
  "encodedUnixMs": 1767130000000,
  "confidence": 0.94
}
```

| Campo | Tipo | Notas |
|---|---|---|
| `delay` | number | Segundos, **UTC now − timestamp del borde**. Dos decimales. |
| `unixMs` | number | `Date.now()` del servidor al leer el frame (UTC) |
| `encodedUnixMs` | number | UTC que llevaban los colores |
| `confidence` | number | 0–1, opcional |

Emite cada **300–500 ms** con lock. Sin lock 3 s → `status: watching`, no inventes delay.

---

## Aspecto del overlay (encoder)

Ticket tipo countdown: cuerpo redondeado + **picos laterales**. El número va en el hueco central (fondo `#14080c`, texto blanco). El timestamp vive en los **4 bordes** (16 px) y en los picos. **No hay celdas de esquina**: las esquinas redondeadas pertenecen al borde de arriba o al de abajo.

```
           C0 (top)
     ◀ C3   12.37s   C1 ▶
           C2 (bottom)
```

| Celda | Dónde |
|---|---|
| C0 | borde de **arriba** entero (incluye las dos esquinas superiores) |
| C1 | borde **derecho** **y pico derecho** |
| C2 | borde de **abajo** entero (incluye las dos esquinas inferiores) |
| C3 | borde **izquierdo** **y pico izquierdo** (checksum XOR de C0⊕C1⊕C2) |

C0…C2 = 9 bits. C3 = checksum.

Hold: **1000 ms** con el mismo color (1 Hz). YouTube 480p tiene ~10 frames para leer cada código.

---

## Paleta (índice = valor 0–7)

Sin negro ni blanco (YouTube los aplasta):

| id | hex | rgb |
|---:|---|---|
| 0 | `#C62828` | 198, 40, 40 |
| 1 | `#2E7D32` | 46, 125, 50 |
| 2 | `#1565C0` | 21, 101, 192 |
| 3 | `#F9A825` | 249, 168, 37 |
| 4 | `#6A1B9A` | 106, 27, 154 |
| 5 | `#00838F` | 0, 131, 143 |
| 6 | `#EF6C00` | 239, 108, 0 |
| 7 | `#AD1457` | 173, 20, 87 |

El hueco central `#14080c` **no** está en la paleta.

---

## Encode (UTC)

```js
const HOLD_MS = 1000;
const MOD = 512;
const MAX_DELAY_MS = 300000;

function encode(utcMs = Date.now()) {
  const bucket = Math.floor(utcMs / HOLD_MS);
  const code = ((bucket % MOD) + MOD) % MOD;
  const digits = [];
  let n = code;
  for (let i = 0; i < 3; i++) {
    digits.push(n & 7);
    n >>= 3;
  }
  digits.push(digits.reduce((a, b) => a ^ b, 0));
  return digits; // [C0, C1, C2, C3]
}
```

Unicidad: `512 * 1000 ms ≈ 8.5 min`. Resolución del reloj: 1 s. Si `delay > 300 s`, descarta.

---

## Decode — buscar el ticket en todo el 480p

No hay posición fija. El streamer lo pone donde quiere.

### 1. Captura 480p

```bash
ffmpeg -loglevel error -i "<HLS_480P_URL>" \
  -vf "scale=854:480:flags=fast_bilinear,fps=10" \
  -f rawvideo -pix_fmt rgb24 -an -
```

`unixMs = Date.now()` cuando llega el frame, **no** el PTS.

### 2. Encontrar el rectángulo

1. Clasifica cada pixel al palet (distancia euclídea RGB; si `> 92` → no palet).
2. Busca un blob horizontal compacto de colores de palet (el marco) alrededor de un interior oscuro.
3. Bounding box del ticket ≈ proporción **ancho/alto entre 2.2 y 4.5** (cuerpo + picos). Los picos salen un poco a los lados.
4. Si no hay lock: ventana deslizante por todo el frame (paso 4–8 px). Valida con checksum. Quédate con la ROI que más frames seguidos decodifique.

El interior oscuro ayuda: el hueco `#14080c` no matchea palet.

### 3. Muestrear los 4 bordes (50 % interior de cada franja)

Sea `x,y,w,h` el **cuerpo** (sin picos), marco ≈ 16 px CSS. En 480p escala con el tamaño detectado: `border = round(h * 16 / 88)` (el ticket mide ~88 px de alto CSS). **No muestrear esquinas como celdas propias.** En C0 y C2 evita los últimos `bw` de cada extremo (ahí se mezclan con el radio); en C1 y C3 evita las uniones con top/bottom.

```
bw = border
C0: caja (x+bw,     y,        w-2*bw, bw)       # top, sin esquinas
C1: caja (x+w-bw,   y+bw,     bw,     h-2*bw)   # right; también vale el pico
C2: caja (x+bw,     y+h-bw,   w-2*bw, bw)       # bottom, sin esquinas
C3: caja (x,        y+bw,     bw,     h-2*bw)   # left; también vale el pico
```

Promedia solo el 50 % interior de cada caja. `digit[i] = nearestPalette(rgb)` o `null`.

### 4. Color → dígito + checksum + delay

```js
function decode(digits, utcMs) {
  if (digits.some(d => d == null)) return null;
  const data = digits.slice(0, 3);
  if ((data.reduce((a, b) => a ^ b, 0)) !== digits[3]) return null;

  let code = 0;
  for (let i = 0; i < 3; i++) code |= (data[i] & 7) << (i * 3);

  const HOLD_MS = 1000;
  const MOD = 512;
  const nowBucket = Math.floor(utcMs / HOLD_MS);
  const base = nowBucket - (nowBucket % MOD);
  let encodedBucket = base + code;
  if (encodedBucket > nowBucket) encodedBucket -= MOD;

  const delayMs = (nowBucket - encodedBucket) * HOLD_MS;
  if (delayMs < 0 || delayMs > 300000) return null;
  return { delay: delayMs / 1000, encodedUnixMs: encodedBucket * HOLD_MS };
}
```

### 5. Suavizado

Mediana de 5 samples válidos. Tira `|sample − mediana| > 1.5 s`. Publica `Math.round(sec * 100) / 100`.

---

## Worker por vídeo

```
0 clientes  → no captures
1+ clientes → un ffmpeg 480p + decoder, fan-out a todos los sockets
último se va → mata ffmpeg ~10 s después
```

Live caído: `status: error`, reintenta cada 8 s si sigue habiendo sockets.

---

## Checklist

- [ ] Un solo overlay, posición libre
- [ ] UTC only
- [ ] Paleta idéntica
- [ ] Cuatro bordes, sin celdas de esquina
- [ ] Checksum XOR en C3 (izquierda)
- [ ] Scan de **todo** el 480p
- [ ] `type: delay` ~3 Hz con lock
- [ ] Un capturador por `q`

Referencia JS del widget: `js/stream-delay.js` (`delayEncode` / `delayDecode`). El servidor debe ser bit-idéntico.
