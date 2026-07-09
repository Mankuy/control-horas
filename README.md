# Control de Horas — PWA offline

App móvil para registrar entradas/salidas, meta semanal (default **27.5 h**, Lun–Jue) y **banco de horas extras** canjeables. 100% usable sin internet tras la primera carga.

## Archivos

| Archivo | Rol |
|---------|-----|
| `index.html` | UI + Tailwind (CDN) + Lucide |
| `app.js` | Lógica, localStorage, auditoría |
| `manifest.json` | Instalación PWA |
| `sw.js` | Service Worker offline |
| `icons/` | Iconos 192 / 512 |

## Cómo abrirla en 3 clics

### Opción A — Local (más rápido)

```bash
cd control-horas-pwa
python3 -m http.server 8788
```

Abrí en el celular (misma Wi‑Fi): `http://IP-DE-TU-PC:8788`  
*(Chrome necesita HTTP o HTTPS; `file://` no registra el Service Worker.)*

### Opción B — GitHub Pages (gratis)

1. Creá un repo (ej. `control-horas`) y subí esta carpeta.
2. Settings → Pages → Branch `main` / root.
3. URL: `https://TU-USUARIO.github.io/control-horas/`

### Opción C — Vercel / Netlify (gratis)

1. Arrastrá la carpeta en [vercel.com](https://vercel.com) o [netlify.com](https://netlify.com) (drag & drop).
2. Listo: te dan un link HTTPS.

## Instalar en el celular (como app nativa)

### Android (Chrome)

1. Abrí el link HTTPS (o HTTP en red local).
2. Menú ⋮ → **Instalar app** / **Agregar a pantalla de inicio**.
3. Abrila desde el icono (modo pantalla completa).

### iPhone (Safari)

1. Abrí el link en Safari.
2. Botón **Compartir** → **Agregar a pantalla de inicio**.
3. Confirmá el nombre y tocá **Agregar**.

## Uso diario

1. **ENTRAR A TRABAJAR** al llegar · **SALIR DEL TRABAJO** al irte.
2. Si se corta la batería o cierra la app: al reabrir, el reloj sigue desde el timestamp de entrada.
3. **Banco**: al cerrar semanas pasadas, el excedente sobre la meta se acredita solo.
4. **Canjear**: restá horas libres con una nota (queda en el log).
5. **Historial**: editá o agregá fichajes manuales si olvidó apretar el botón.
6. **Config**: meta semanal, días laborales y saldo inicial del banco.

## Datos

Todo vive en `localStorage` del dispositivo. Exportá un backup JSON desde Config de vez en cuando.

## Valores por defecto

- Meta: **27.5 h/semana**
- Días: **Lunes a Jueves**
- Banco inicial: **0 h**
