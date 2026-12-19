# 🔮 Esfera Rooms

Salas donde cada jugador sube la foto de su esfera, todos votan del 1 al 10 y al final sale el **Top 10**.

**Sin servidor ni cuentas:** todo se guarda de forma local en el navegador del administrador (IndexedDB).

- **Administrador**: abre la página, crea una contraseña la primera vez (queda solo en su navegador) y crea salas con un límite de jugadores. Comparte el QR o el enlace.
- **Jugadores**: sin contraseña. Escanean el QR, escriben su nombre y suben su esfera. Si recargan, vuelven a su lugar.
- Las partidas viven en el navegador del admin; los celulares de los jugadores se conectan directo a él (WebRTC, vía PeerJS).

## Flujo

1. Admin crea la sala → aparece QR y código.
2. Jugadores entran y suben su esfera (*Subiendo esferas*).
3. Admin abre la votación → cada jugador califica las esferas de los demás (no la propia).
4. Admin cierra → todos ven el Top 10 por promedio.

## Límites a tener en cuenta

- **El admin debe mantener la página abierta** mientras se juega. Si la cierra, los jugadores no pueden conectarse hasta que la vuelva a abrir (las partidas siguen guardadas).
- Administra siempre desde el **mismo navegador y dispositivo**: ahí están los datos. Si borras los datos del sitio, se pierden las partidas.
- La contraseña de admin protege solo la interfaz de ese navegador; no es seguridad de servidor.
- Redes muy restrictivas (algunas redes móviles o de empresa) pueden impedir la conexión directa.
- Se usa el servicio público gratuito de PeerJS solo para que los dispositivos se encuentren; las fotos y votos no se guardan allí.
