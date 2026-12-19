# 🔮 Esfera Rooms

Salas donde cada jugador sube la foto de su esfera, todos votan del 1 al 10 y al final sale el **Top 10**.

**Todo es local, en la misma red Wi‑Fi:** el administrador ejecuta un pequeño servidor en su computadora y los jugadores entran a su IP escaneando un QR. Sin internet, sin cuentas, sin servicios externos.

## Cómo jugar

1. **Administrador**: instala [Node.js](https://nodejs.org) (18+), descarga este repo (*Code → Download ZIP*) y en la carpeta ejecuta:
   ```
   node server.js
   ```
   (o doble clic en `iniciar.bat`). La consola muestra la **contraseña de admin** y la **dirección de red**.
   Para fijar tu propia contraseña: `ADMIN_PASSWORD=miclave node server.js` (en PowerShell: `$env:ADMIN_PASSWORD="miclave"; node server.js`).
2. El admin abre `http://localhost:3000`, entra con la contraseña, crea la sala (nombre + número de jugadores) y muestra el **QR**.
3. Los **jugadores** (mismo Wi‑Fi) escanean el QR, escriben su nombre — sin contraseña — y suben su esfera.
4. El admin **abre la votación**: cada jugador califica del 1 al 10 las esferas de los demás (no la propia).
5. El admin **cierra** y todos ven el **Top 10** por promedio.

## Usar solo tu teléfono (Android + punto de acceso)

El teléfono hace de servidor y de Wi‑Fi a la vez; no hace falta computadora ni internet.

1. Instala **Termux** desde [F-Droid](https://f-droid.org/packages/com.termux/) (la versión de Play Store está desactualizada).
2. En Termux (necesitas internet solo esta vez):
   ```
   pkg update && pkg install nodejs git
   git clone https://github.com/jesusantonioaguilardev/esfera-rooms
   cd esfera-rooms
   ```
3. Activa el **punto de acceso Wi‑Fi** del teléfono y pide a los jugadores que se conecten a él.
4. Inicia el servidor (`termux-wake-lock` evita que el sistema lo duerma):
   ```
   termux-wake-lock
   node server.js
   ```
   Anota la **contraseña de admin** que imprime.
5. En el navegador del mismo teléfono abre `http://localhost:3000`, entra como administrador y crea la sala. En el QR elige la IP del hotspot (normalmente **192.168.43.1**). Si es otra, arranca con `HOST_IP=la.ip node server.js`.
6. Los jugadores escanean el QR con su cámara.

Consejos: no cierres Termux (déjalo en segundo plano), desactiva el ahorro de batería para Termux y ten el teléfono cargando. En iPhone no hay una forma sencilla de correr Node; usa una computadora o un Android como servidor.

## Base de datos

Cada partida es un archivo `data/<CÓDIGO>.json` en la computadora del admin. Se conservan si reinicias el servidor; eliminar una sala borra su archivo.

## Notas

- Si la PC tiene varias redes (VPN, VirtualBox…), el QR trae un selector de IP: elige la del Wi‑Fi compartido.
- Si los celulares no conectan, permite Node.js en el firewall de Windows (red privada) y revisa que el Wi‑Fi no tenga "aislamiento de clientes".
- El tráfico es HTTP dentro de tu red local, sin cifrar; úsalo en una red de confianza.
- Pruebas manuales de la API: ver `tests/flow.js` (`node tests/flow.js`).
- GitHub Pages solo muestra las instrucciones; el juego necesita el servidor local.
