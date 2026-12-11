# Visor de catálogos Flipbook

Visor web que muestra un catálogo PDF como una revista física: páginas que se curvan al pasarlas, sombras, portada y contraportada sueltas y páginas interiores enfrentadas. El PDF se muestra tal cual, sin rediseñarlo, sin cambiar colores ni proporciones y sin marcas de agua.

- **Renderizado:** PDF.js 6.5 (incluido en `vendor/pdfjs`, no depende de CDNs externos)
- **Efecto de página:** StPageFlip 2.0.7 (incluido en `vendor/page-flip`)
- **Sin compilación:** HTML, CSS y JavaScript estáticos

## Estructura

```
index.html                       Página del visor
css/styles.css                   Estilos (fondo gris oscuro, barras, responsive)
js/config.js                     Configuración editable (catálogo, título, opciones)
js/app.js                        Lógica del visor
catalogos/brochure-institucional.pdf   Catálogo que se abre por defecto
vendor/                          Librerías PDF.js y StPageFlip
vercel.json                      Cabeceras de caché y tipos de archivo para Vercel
```

## Publicar en Vercel

**Opción A: desde GitHub (todo en el navegador, sin instalar nada)**
1. En https://github.com cree un repositorio nuevo (por ejemplo `catalogo-rollos`).
2. En el repositorio pulse **Add file → Upload files** y arrastre **el contenido** de la carpeta `flipbook-catalogo` (no la carpeta en sí). Pulse **Commit changes**.
3. En https://vercel.com/new inicie sesión con GitHub, elija el repositorio y pulse **Import**.
4. Framework Preset: **Other**. Sin comando de build. Pulse **Deploy**.
5. Vercel entrega el enlace público, del tipo `https://catalogo-rollos.vercel.app`. Cada cambio que suba al repositorio se publica solo.

**Opción B: con la línea de comandos (requiere Node.js de https://nodejs.org)**
```bash
cd flipbook-catalogo
npx vercel --prod
```
La primera vez abre el navegador para iniciar sesión; acepte las opciones por defecto con Enter.

Para usar un dominio propio (por ejemplo `catalogo.rollosyetiquetas.com`): en Vercel vaya a Project → Settings → Domains.

## Cambiar o agregar catálogos

- **Reemplazar el catálogo:** sustituya `catalogos/brochure-institucional.pdf` por el nuevo PDF (con el mismo nombre) y vuelva a desplegar.
- **Varios catálogos en el mismo sitio:** copie más PDF en `catalogos/` y comparta enlaces así:
  `https://su-sitio.vercel.app/?pdf=catalogos/lista-de-precios.pdf`
  Por seguridad, solo se abren PDF alojados en el mismo sitio.
- **Enlace a una página concreta:** agregue `#p=` y el número de página, por ejemplo `https://su-sitio.vercel.app/#p=9`. El enlace se actualiza mientras se navega, así que se puede copiar de la barra del navegador.

## Opciones (`js/config.js`)

| Opción | Para qué sirve |
|---|---|
| `pdfUrl` | Catálogo que se abre por defecto |
| `title` | Título de la pestaña y de la barra superior |
| `pageOrder` | Orden de páginas a mostrar. Está en `"29,2-28"`: la portada blanca (pág. 29) reemplaza la negra (pág. 1) y la pág. 28 queda de contraportada. Vacío = PDF completo en su orden |
| `showCover` | Portada y contraportada sueltas (`true`) |
| `allowUpload` | Botón para abrir un PDF del equipo, y arrastrar y soltar. El archivo no se sube a ningún servidor. Está en `false` (enlace de clientes); agregue `?subir=1` al enlace para mostrarlo igual |
| `allowDownload` | Botón de descarga del PDF (apagado por defecto) |
| `spineShadow` | Sombra suave en el lomo de las páginas enfrentadas |
| `flipTime` | Duración del paso de página en milisegundos |
| `maxZoom` | Zoom máximo (4 = 400 %) |

## Uso

| Acción | Escritorio | Tablet / celular |
|---|---|---|
| Pasar página | Clic en la página, arrastrar la esquina, flechas ← →, botones | Deslizar, tocar el borde, botones |
| Zoom | Rueda del ratón, botones + / −, teclas + − 0 | Pellizcar, botones |
| Desplazarse con zoom | Arrastrar | Arrastrar con un dedo |
| Quitar zoom | Doble clic, tecla 0 o Esc, clic en el porcentaje | Doble toque |
| Pantalla completa | Botón o tecla F | Botón |
| Ir a una página | Escribir el número en el indicador | Igual |

## Notas técnicas

- **Carga progresiva:** el PDF se descarga por partes (HTTP Range, que Vercel admite). Solo se piden los datos de las páginas visibles y sus vecinas; las páginas lejanas se liberan de memoria. La primera página aparece en segundos aunque el PDF pese 20 MB.
- **Calidad del zoom:** al hacer zoom, las páginas visibles se vuelven a dibujar a mayor resolución (con un tope por página para no saturar la memoria de los celulares).
- **Una o dos páginas:** el visor muestra doble página cuando la pantalla es ancha (computador, tablet horizontal, celular horizontal) y una sola cuando es angosta (celular o tablet en vertical).
- **Contraportada suelta:** si el PDF tiene un número impar de páginas, se agrega una hoja blanca antes de la contraportada para que esta quede sola, como en una revista impresa. La hoja blanca no cuenta en el indicador de páginas.
- **iPhone:** Safari en iPhone no permite la pantalla completa real en páginas web; ahí el botón oculta las barras del visor para ganar espacio.
- **Para que pese menos:** si exporta el PDF desde Illustrator o InDesign con la opción "Optimizar para vista rápida en Web", la primera página carga todavía más rápido.
- **Probar en su computador:** sirva la carpeta con un servidor que admita Range, por ejemplo `npx http-server . -p 8080`, y abra `http://localhost:8080`. Abrir `index.html` con doble clic no funciona porque el navegador bloquea la carga del PDF desde archivos locales.

## Licencias

PDF.js (Apache 2.0) y StPageFlip (MIT). Ninguna agrega marcas de agua. Sus licencias van en `vendor/`.
