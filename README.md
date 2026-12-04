# FocusGuard

Extensión ligera para navegadores **Chrome / Chromium** (Chrome, Brave, Edge, Arc, Opera) basada en **Manifest V3**, pensada para estudiar sin distracciones.

## Funcionalidades principales

- **Grupos de bloqueo independientes**: crea distintos grupos (por ejemplo *Redes sociales*, *Estudio profundo* o *Modo exámenes*), cada uno con su propio modo:
  - **Permanente**: siempre bloqueado.
  - **Temporizador**: bloqueado durante un tiempo elegido (30 min, 1 h, 2 h, 4 h o duración personalizada de 5 min a 24 h) con desactivación automática al finalizar.
  - **Inactivo**: guardado y listo para activar en un clic cuando empieces a estudiar.
- **Doble filtro para desbloquear**:
  1. **Cuenta atrás activa** (por defecto 20 segundos, configurable entre 5 y 120s): se pausa automáticamente si cambias de pestaña o quitas el foco a la ventana.
  2. **PIN o contraseña personal**: almacenado localmente con Web Crypto (`PBKDF2-SHA256` y salt aleatorio).
- **Desbloqueo temporal**: tras superar los filtros, permite elegir acceso breve de **5, 10 o 15 minutos**; al vencer el tiempo, vuelve a bloquear y redirige las pestañas abiertas.
- **Protección anti-impulsos ("fácil endurecer, difícil relajar")**:
  - Añadir webs, crear grupos, activar o ampliar temporizadores es inmediato.
  - Desactivar/eliminar grupos activos, quitar webs de un grupo activo, pausar el bloqueador o reducir filtros exige superar el reto completo.
- **Respaldo local**: exportación e importación aditiva en JSON.

## Instalación en Chrome / Chromium

No requiere compilación ni dependencias externas:

1. Clona o descarga este repositorio.
2. Abre `chrome://extensions` (o `brave://extensions` / `edge://extensions`).
3. Activa el **Modo de desarrollador** en la esquina superior derecha.
4. Pulsa **Cargar descomprimida** y selecciona la carpeta del repositorio.
5. Abre **Configuración** desde el icono de FocusGuard para definir tu PIN personal y crear tus grupos de estudio.

## Estructura del proyecto

```text
├── manifest.json
├── icons/                # Iconos PNG (16, 48, 128 px)
├── src/
│   ├── background.js     # Service worker (DNR, alarmas, verificación de retos)
│   ├── lib/              # Lógica pura (dominios, crypto PBKDF2, reglas, retos, storage)
│   └── ui/               # Popup, pantalla de bloqueo y página de configuración
└── tests/                # Pruebas unitarias y de integración ejecutables en Chromium
```
