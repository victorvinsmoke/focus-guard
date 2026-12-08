# FocusGuard para Android

App nativa en **Kotlin + Jetpack Compose** (Android 8.0+ / API 26–36) para bloquear **apps instaladas** y **páginas web** durante tus sesiones de estudio, con grupos independientes, temporizadores, **límites diarios individuales por app o web** (máx. **5 minutos extra** pasando los filtros al agotar la cuota) y doble filtro (cuenta atrás activa + PIN personal).

<table>
  <tr>
    <td align="center" width="33%">
      <img src="../docs/images/android-groups.png" alt="Grupos y temporizadores" width="230" /><br />
      <sub>Grupos de apps y webs</sub>
    </td>
    <td align="center" width="33%">
      <img src="../docs/images/android-blocked.png" alt="Pantalla de bloqueo" width="230" /><br />
      <sub>Doble filtro al abrir una app</sub>
    </td>
    <td align="center" width="33%">
      <img src="../docs/images/android-settings.png" alt="Ajustes y privacidad" width="230" /><br />
      <sub>Privacidad, PIN y cuenta atrás</sub>
    </td>
  </tr>
</table>

---

## Cómo instalarla en tu móvil

### Opción A: Instalar el APK directamente (recomendado)

1. Desde tu teléfono Android, abre [**GitHub Releases**](https://github.com/victorvinsmoke/focus-guard/releases/latest) y descarga `FocusGuard-android-v1.1.0-debug.apk`.
2. Toca el archivo descargado y autoriza la instalación desde tu navegador/gestor de archivos si Android lo solicita.
3. Abre **FocusGuard** y pulsa **Abrir Ajustes de Accesibilidad**.
4. Busca **FocusGuard — Bloqueador de estudio** y actívalo.
   - **En Android 13, 14 y 15:** por seguridad, Android bloquea el acceso de accesibilidad a APKs instalados fuera de Play Store hasta que lo autorices manualmente. Si el interruptor aparece gris:
     1. Ve a **Ajustes → Aplicaciones → Ver todas → FocusGuard**.
     2. Toca el icono **`⋮`** en la esquina superior derecha y selecciona **Permitir ajustes restringidos**.
     3. Vuelve a **Ajustes → Accesibilidad** y activa **FocusGuard**.
5. Entra en la pestaña **Ajustes y seguridad** para definir tu **PIN personal** y los segundos de cuenta atrás (20s por defecto, configurable entre 5 y 120s).
6. Crea tus grupos en la pestaña **Grupos** (por ejemplo *Redes sociales* en modo **Permanente** y *Estudio profundo* con temporizador de **2h**) y añade apps o dominios web.

### Opción B: Compilar desde el código fuente

Requisitos: **JDK 17** y **Android SDK (API 36)**.

```bash
cd android
./gradlew testDebugUnitTest lintDebug assembleDebug
```

El APK se genera en:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

Para instalarlo por USB con depuración activada:

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

---

## Navegadores compatibles para bloqueo web

`FocusAccessibilityService` lee únicamente el nodo exacto de la barra de direcciones (`findAccessibilityNodeInfosByViewId`) cuando el primer plano corresponde a un navegador conocido:

- Google Chrome (estable, Beta, Dev y Canary)
- Brave
- Microsoft Edge
- Mozilla Firefox (estable, Beta y Focus)
- Samsung Internet
- Opera, Opera GX y Opera Mini
- Vivaldi
- DuckDuckGo

---

## Bajo consumo y seguridad

- **Cero permisos de red (`INTERNET`):** la app no solicita ningún permiso de red; el sistema impide físicamente que envíe historial, URLs o datos fuera del dispositivo.
- **Sin `QUERY_ALL_PACKAGES`, `SYSTEM_ALERT_WINDOW` ni `BIND_DEVICE_ADMIN`:** usa `<queries>` acotado a `MAIN/LAUNCHER` para mostrar solo las apps instaladas que puedes abrir.
- **Sin polling ni VPN en segundo plano:** solo reacciona a cambios de ventana (`notificationTimeout="300"` ms) con estado en memoria (`StateFlow`) y *debounce* de 450 ms en navegadores. Si no hay grupos activos, retorna inmediatamente.
- **Accesibilidad acotada:** `canPerformGestures="false"`, ignora nodos `isPassword` y barras de direcciones enfocadas (`isFocused`) para no interrumpir mientras escribes, y nunca escribe URLs en logs.
- **Componentes y datos endurecidos:**
  - `BlockOverlayActivity` y `FocusAccessibilityService` tienen `android:exported="false"`.
  - `android:allowBackup="false"` y exclusión total en `backup_rules.xml` y `data_extraction_rules.xml`.
  - `FLAG_SECURE` en `MainActivity` y `BlockOverlayActivity` para evitar capturas o miniaturas con el PIN.
  - PIN almacenado como hash `PBKDF2WithHmacSHA256` (120.000 iteraciones + salt aleatorio de 16 bytes + comparación en tiempo constante) y cuenta atrás medida con reloj monotónico (`SystemClock.elapsedRealtime()`).
