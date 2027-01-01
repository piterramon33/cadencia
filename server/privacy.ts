import type { Config } from './config.ts'
import { SESSION_DAYS } from './security.ts'

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function contactLink(contact: string): string {
  const safe = escape(contact)
  if (/^https:\/\/\S+$/.test(contact)) return `<a href="${safe}">${safe}</a>`
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) return `<a href="mailto:${safe}">${safe}</a>`
  return safe || 'la persona que te dio acceso a la app'
}

/** Tiene que decir lo que el código hace. Si cambia qué se guarda o a quién se manda, cambia esta página. */
export function privacyPage(config: Config): string {
  const contact = contactLink(config.contact)
  return `<!doctype html>
<html lang="es-AR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacidad · Cadencia</title>
<style>
body { margin: 0; background: #dfe1e0; color: #23262b; font: 17px/1.6 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif; }
main { max-width: 42rem; margin: 0 auto; padding: 3rem 1.25rem 4rem; }
h1, h2 { font-family: Bahnschrift, 'DIN Alternate', 'Roboto Condensed', 'Arial Narrow', sans-serif; line-height: 1.2; }
h1 { font-size: 2rem; margin: 0 0 1rem; }
h2 { font-size: 1.25rem; margin: 2.25rem 0 0.5rem; }
a { color: inherit; overflow-wrap: anywhere; }
li { margin: 0.4rem 0; }
</style>
</head>
<body>
<main>
<h1>Privacidad</h1>
<p>Cadencia organiza contenido y lo publica en las cuentas de Instagram, Facebook y X que cada persona conecta. Esta página cuenta qué datos usa para hacerlo.</p>
${config.demo ? '<p><strong>Esta es la demo.</strong> No conecta cuentas reales ni recibe archivos. Cada espacio de prueba se borra después de un día.</p>' : ''}
<h2>Qué se guarda</h2>
<ul>
<li>Tu nombre, tu correo y tu contraseña. La contraseña se guarda transformada y no se puede leer.</li>
<li>De cada red conectada: el nombre, el usuario, el identificador y el permiso para publicar. El permiso se guarda cifrado.</li>
<li>Los textos, las fotos, los videos y los horarios que cargás, y el resultado de cada envío.</li>
<li>Una cookie para mantener tu sesión, que dura hasta ${SESSION_DAYS} días. La app no usa cookies de publicidad ni de seguimiento.</li>
</ul>
<h2>Para qué se usa</h2>
<p>Solo para mostrarte tu calendario y publicar lo que programaste. Los datos no se venden ni se usan para publicidad.</p>
<h2>Con quién se comparte</h2>
<ul>
<li>Con Meta y X: el contenido que elegís publicar en cada una.</li>
<li>Con el proveedor de alojamiento donde funciona la app, que guarda los datos.</li>
<li>Con Anthropic, solo si el asistente de textos está activado y lo usás: tu pedido, la descripción de tu marca, tus temas y los textos necesarios para responder.</li>
</ul>
<p>Las fotos y los videos tienen una dirección difícil de adivinar, pero quien la tenga puede abrirlos. Instagram y Facebook los descargan desde ahí.</p>
<h2 id="borrar">Cómo borrar tus datos</h2>
<ul>
<li>En Cuentas podés desconectar una red. Eso borra el permiso guardado. También podés quitarle el acceso a la app desde la configuración de Facebook, Instagram o X.</li>
<li>Al borrar un posteo se borra de la app. Sus archivos se eliminan después, si ningún otro posteo los usa. Lo que ya salió en las redes se borra desde cada red.</li>
<li>Para borrar tu cuenta y todo lo demás, escribí a ${contact}.</li>
</ul>
<h2>Contacto</h2>
<p>Por cualquier duda sobre tus datos, escribí a ${contact}.</p>
</main>
</body>
</html>`
}
