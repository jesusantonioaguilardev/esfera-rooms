# 🔮 Esfera Rooms

Salas donde cada jugador sube la foto de su esfera, todos votan del 1 al 10 y al final sale el **Top 10**.

- **Jugadores**: sin contraseña. Escanean el QR (o escriben el código), ponen su nombre y listo.
- **Administrador**: correo + contraseña. Crea salas (con límite de jugadores), comparte el QR, abre la votación y cierra para mostrar ganadores.
- Sitio estático en GitHub Pages + backend en Supabase (auth, base de datos, almacenamiento).

## Configuración (una sola vez)

1. Crea un proyecto en [supabase.com](https://supabase.com).
2. **Authentication → Sign In / Providers**: activa **Allow anonymous sign-ins** (así entran los jugadores sin contraseña).
3. **SQL Editor**: pega y ejecuta todo `supabase.sql`.
4. **Authentication → Users → Add user**: crea tu cuenta de administrador (correo + contraseña, marca *Auto Confirm*). Luego en el SQL Editor:
   ```sql
   update profiles set is_admin = true where id = (select id from auth.users where email = 'TU_CORREO');
   ```
5. **Settings → API**: copia *Project URL* y la clave *anon public* en `config.js`. (Nunca la `service_role`.)
6. Commit y push; GitHub Pages publica solo.
7. **Authentication → URL Configuration**: pon la URL de tu página como *Site URL*.

## Flujo

1. Admin crea la sala (nombre + número de jugadores) → aparece QR y código.
2. Jugadores entran y suben su esfera (fase *Subiendo esferas*).
3. Admin abre la votación → cada jugador califica las esferas de los demás (no la propia).
4. Admin cierra → todos ven el Top 10 por promedio.

Seguridad: las reglas están en Postgres (RLS) — nadie puede votar su propia foto, votar fuera de fase ni ver resultados antes del cierre.
