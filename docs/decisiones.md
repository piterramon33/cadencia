# Decisiones

Registro corto de por qué Cadencia está hecha así.

1. **Mismo stack que Romaneo.** Hono, SQLite de Node, React y Vite. Ya corre en el mismo hosting, sin base externa ni servicios pagos.
2. **Publicar es un "tick" repetible.** Una función publica todo lo vencido. La llaman un temporizador interno y un cron del hosting. Si el proceso se duerme, el cron lo despierta; si corren los dos a la vez, no pasa nada.
3. **Un envío se reserva antes de salir.** La reserva se toma con el bloqueo de escritura de SQLite, así dos procesos no pueden publicar lo mismo.
4. **Ante la duda, no se reintenta.** Si la red corta justo después de pedir la publicación, no se sabe si salió. Ese envío queda en "Revisar" y decide una persona. Un posteo duplicado es peor que uno demorado.
5. **Cada paso externo se guarda.** El contenedor de Instagram y el id publicado se escriben apenas llegan, para retomar sin repetir.
6. **Los datos viven fuera de la carpeta publicada.** Un despliegue nuevo no borra cuentas, posteos ni archivos.
7. **Los tokens se guardan cifrados** (AES-256-GCM) con una clave que solo está en las variables de entorno.
8. **Todo pertenece a un espacio de trabajo** (`workspace_id`) desde el primer día. Es lo que permite venderla después sin rehacer la base.
9. **La demo pública simula los envíos.** Nunca comparte base ni credenciales con la instancia real.

## Fuera de esta versión

- TikTok: mientras la app no pase su auditoría, solo publica en cuentas privadas.
- Cobros y planes. Primero, uso propio.
