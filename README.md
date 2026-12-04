# FocusGuard

FocusGuard es una extensión Manifest V3 para navegadores basados en Chromium (Chrome, Brave, Edge, Arc y Opera) que bloquea dominios distractores durante sesiones de estudio y exige superar dos filtros antes de conceder acceso temporal o relajar reglas activas.

## Cómo funciona

Los sitios se organizan en grupos independientes. Cada grupo puede estar bloqueado de forma permanente, activado con un temporizador (30 min, 1 h, 2 h, 4 h o una duración personalizada entre 5 minutos y 24 horas) o guardado en estado inactivo para activarlo en un clic al empezar a estudiar. Cuando vence un temporizador, el grupo pasa a inactivo automáticamente sin desbloquear dominios que sigan cubiertos por otro grupo activo.

Para abrir un sitio bloqueado hay que pasar dos filtros seguidos: una cuenta atrás activa (20 segundos por defecto, configurable entre 5 y 120s) que se detiene si cambias de pestaña o pierdes el foco, y un PIN o contraseña personal guardado localmente como hash PBKDF2-SHA256 con salt aleatorio. Al superarlos, puedes desbloquear el dominio durante 5, 10 o 15 minutos; cuando el tiempo expira, las pestañas abiertas en ese dominio vuelven a bloquearse.

La protección sigue una regla asimétrica: crear grupos, añadir páginas, activar bloqueos o ampliar temporizadores se aplica al instante. Desactivar o eliminar un grupo activo, quitar dominios de un grupo en marcha, pausar el bloqueador o reducir los filtros requiere completar el mismo reto. También incluye exportación e importación aditiva de grupos en JSON.

## Instalación local

1. Clona o descarga este repositorio (no necesita paso de compilación ni dependencias externas).
2. Abre `chrome://extensions` (o `brave://extensions` / `edge://extensions`).
3. Activa el **Modo de desarrollador** en la esquina superior derecha.
4. Pulsa **Cargar descomprimida** y selecciona la carpeta del repositorio.
5. Abre **Configuración** desde el icono de FocusGuard para definir tu PIN y crear tus grupos.

## Estructura

```text
├── manifest.json
├── icons/                # Iconos PNG (16, 48 y 128 px)
├── src/
│   ├── background.js     # Service worker (reglas DNR, alarmas y validación de retos)
│   ├── lib/              # Dominios, PBKDF2, reglas, retos, formato de tiempo y storage
│   └── ui/               # Popup, pantalla de bloqueo y página de configuración
└── tests/                # Pruebas unitarias y de integración en Chromium
```
