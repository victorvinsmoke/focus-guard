# FocusGuard

Bloqueador de estudio ligero y sin conexión con **grupos independientes**, **temporizadores** (permanente o por horas/minutos), **límites de uso diario individuales por app o web** (p. ej. YouTube 30 min/día, con un máximo estricto de **5 minutos extra** pasando los filtros al agotarse) y **doble filtro de desbloqueo** (cuenta atrás activa + PIN personal). Disponible en este repositorio para:

- **Navegadores Chromium** (Chrome, Brave, Edge, Arc y Opera) — raíz del repositorio (Manifest V3)
- **Móviles Android 8.0+** (bloquea tanto **apps instaladas** como **páginas web**) — carpeta [`android/`](android/)

---

## Extensión para Chrome / Chromium

Los sitios se organizan en grupos independientes (permanente, temporizador de 5 min a 24 h o inactivo). Para abrir una web bloqueada debes superar la cuenta atrás activa (se pausa si cambias de pestaña) y tu PIN personal (PBKDF2-SHA256), tras lo cual puedes elegir un acceso temporal de 5, 10 o 15 minutos.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/images/chrome-popup.png" alt="Popup de FocusGuard en Chrome" width="240" /><br />
      <sub>Popup con grupos y temporizadores</sub>
    </td>
    <td align="center" width="34%">
      <img src="docs/images/chrome-blocked.png" alt="Pantalla de bloqueo con filtros" width="300" /><br />
      <sub>Pantalla de bloqueo con doble filtro</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/images/chrome-options.png" alt="Página de configuración" width="300" /><br />
      <sub>Configuración de PIN, espera y grupos</sub>
    </td>
  </tr>
</table>

### Instalación en Chrome / Brave / Edge

No requiere compilación ni dependencias externas:

1. Clona o descarga este repositorio.
2. Abre `chrome://extensions` (o `brave://extensions` / `edge://extensions`).
3. Activa el **Modo de desarrollador** en la esquina superior derecha.
4. Pulsa **Cargar descomprimida** y selecciona la carpeta raíz de este repositorio.
5. Abre **Configuración** desde el icono de FocusGuard para definir tu PIN y tus grupos.

---

## App nativa para Android

La app en [`android/`](android/) (Kotlin + Jetpack Compose) replica la misma lógica bloqueando **apps instaladas** (Instagram, TikTok, YouTube, juegos…) y **dominios web** en los navegadores más usados (Chrome, Brave, Edge, Firefox, Samsung Internet, Opera, Vivaldi y DuckDuckGo), con consumo mínimo de batería y **sin permiso de `INTERNET`**.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/images/android-groups.png" alt="Grupos y temporizadores en Android" width="230" /><br />
      <sub>Grupos de apps y webs con temporizadores</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/images/android-blocked.png" alt="Pantalla de bloqueo sobre una app" width="230" /><br />
      <sub>Bloqueo con cuenta atrás activa y PIN</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/images/android-settings.png" alt="Ajustes y privacidad en Android" width="230" /><br />
      <sub>Seguridad, PIN PBKDF2 y cuenta atrás</sub>
    </td>
  </tr>
</table>

### Instalación rápida en Android

1. Descarga el archivo `FocusGuard-android-v1.1.0-debug.apk` desde la sección [**Releases**](https://github.com/victorvinsmoke/focus-guard/releases/latest) (o compílalo tú mismo siguiendo [`android/README.md`](android/README.md)).
2. Abre el `.apk` en tu móvil e instálalo.
3. Abre **FocusGuard**, pulsa **Abrir Ajustes de Accesibilidad** y activa **FocusGuard — Bloqueador de estudio**.
   - **Nota en Android 13 o superior:** si el interruptor aparece deshabilitado al instalar desde APK, entra en **Ajustes → Aplicaciones → FocusGuard → menú `⋮` (arriba derecha) → Permitir ajustes restringidos**, y vuelve a activarlo.
4. Configura tu PIN en **Ajustes y seguridad** y crea tus grupos de estudio.

Para instrucciones detalladas de compilación, auditoría de permisos y pruebas de la app Android, consulta [`android/README.md`](android/README.md).

---

## Estructura del repositorio

```text
├── manifest.json          # Extensión Chromium (Manifest V3)
├── icons/                 # Iconos de la extensión
├── src/                   # Service worker, lógica pura y UI de la extensión
├── tests/                 # Pruebas unitarias y de integración en Chromium
├── android/               # App nativa Android (Kotlin + Jetpack Compose)
│   ├── README.md          # Guía de instalación, compilación y seguridad Android
│   └── app/               # Código fuente, manifiesto endurecido y pruebas JUnit
└── docs/images/           # Capturas de pantalla para la documentación
```
