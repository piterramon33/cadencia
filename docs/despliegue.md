# Despliegue en Hostinger

Se publican dos sitios con el mismo código:

| | Demo para el portafolio | Instancia real |
| --- | --- | --- |
| Variable clave | `DEMO=1` | `APP_KEY`, `SETUP_CODE` y las claves de las redes |
| Datos | `~/.cadencia-demo` | `~/.cadencia` |
| Publica de verdad | No | Sí |

No comparten base ni claves.

## Pasos

1. Crear el subdominio como aplicación Node.js 24.
2. Comando de construcción: `npm ci && npm run build`. Archivo de entrada: `server.js`.
3. Variables de entorno: las de `.env.example`, más `HOST=0.0.0.0` si el hosting lo pide. `BASE_URL` es obligatoria y lleva la dirección con `https://`: sin ella la app se comporta como en una computadora local y guarda los datos dentro de la carpeta publicada. Las claves las carga el dueño en el panel, en Variables de entorno, donde también se puede importar un archivo `.env`. Conviene completar `CONTACT`: es el contacto que muestra `/privacidad`.
4. Crear una tarea programada que llame cada minuto a la dirección de abajo. Si el hosting duerme la app cuando nadie la usa, esto la despierta para publicar:

   ```
   curl -fsS https://TU-DIRECCION/api/tick
   ```

5. Abrir el sitio y crear la cuenta principal con el código de instalación.

## Copias de seguridad

Todo está en la carpeta de datos: `cadencia.db` y `media/`. Guardá `APP_KEY` en otro lado: sin ella, la copia no puede leer los accesos a las redes y hay que reconectarlas.

## Si el servidor estuvo caído

Lo que se pasó menos de seis horas sale al volver. Lo anterior queda como "No salió", para que una persona decida.
