# Control de Horas — PWA offline

App de fichaje + banco de horas extras. **Una vez instalada en el celular, funciona sin internet y sin la PC de casa.**

## URL pública (GitHub Pages)

Repo: https://github.com/Mankuy/control-horas  

Cuando Pages esté activo:

**https://mankuy.github.io/control-horas/**

### Activar Pages (solo una vez, en la PC)

1. Abrí: https://github.com/Mankuy/control-horas/settings/pages  
2. **Source** → *GitHub Actions* (o Branch `main` / root `/`)  
3. Guardá. Esperá 1–2 min.

Si el workflow pide aprobación: Actions → Deploy Pages → Enable / Approve.

## Instalar en el celular (el paso que importa)

Hacelo **una vez con datos o Wi‑Fi**. Después no necesita red de casa ni PC.

### Android (Chrome)

1. Abrí la URL de GitHub Pages (HTTPS).  
2. Dejá que cargue 5–10 s (cachea offline).  
3. Menú **⋮ → Instalar app** / *Agregar a pantalla de inicio*.  
4. Abrí **desde el icono**, no desde el navegador.

### iPhone (Safari)

1. Abrí la URL en **Safari**.  
2. **Compartir → Agregar a pantalla de inicio**.  
3. Abrí **desde el icono**.

### Probar que es offline de verdad

1. Activá **modo avión**.  
2. Abrí la app desde el icono.  
3. Debe abrir y fichar normal. Los datos viven en el teléfono (`localStorage`).

## Por qué fallaba en el trabajo

Usar `http://192.168.1.2:8788` solo sirve en la Wi‑Fi de casa (apunta a tu PC).  
Además, en HTTP de red local el Service Worker a veces **no se registra**, así que no hay cache offline.

Solución: URL **HTTPS fija** + **instalar** en pantalla de inicio.

## Backup

Config → **Exportar backup JSON**. Guardalo en Drive/WhatsApp por las dudas.

## Defaults

- Meta: **27.5 h/semana**  
- Días: **Lun–Jue**  
- Banco inicial: **0 h** (editable en Config)
