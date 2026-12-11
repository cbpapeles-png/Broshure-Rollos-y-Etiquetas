/*
 * Configuración del visor de catálogos.
 * Edite estos valores y vuelva a desplegar en Vercel.
 */
window.FLIPBOOK_CONFIG = {
  // Catálogo que se abre por defecto (ruta dentro del proyecto).
  // Para abrir otro catálogo sin cambiar este archivo use:  https://su-dominio/?pdf=catalogos/otro.pdf
  pdfUrl: "catalogos/brochure-institucional.pdf",

  // Título de la pestaña del navegador. Si se deja vacío se usa el título interno del PDF.
  title: "Brochure Institucional · Rollos & Etiquetas",

  // Orden de las páginas del PDF que se muestran (rangos separados por coma).
  // "29,2-28": la portada blanca (pág. 29 del PDF) reemplaza la negra (pág. 1); la pág. 28 queda como contraportada.
  // Déjelo vacío ("") para mostrar el PDF completo en su orden original.
  pageOrder: "29,2-28",

  // Portada y contraportada como hojas individuales; páginas interiores enfrentadas.
  showCover: true,

  // Botón para que el usuario abra un PDF desde su equipo (solo se ve en su navegador, no se sube a ningún servidor).
  // Con true también se puede arrastrar y soltar un PDF sobre el visor.
  // En false (enlace para clientes) el botón se puede mostrar igual agregando ?subir=1 al enlace.
  allowUpload: false,

  // Mostrar botón de descarga del PDF. Por defecto apagado.
  allowDownload: false,

  // Sombra suave en el lomo (centro) de las páginas enfrentadas, como en una revista impresa.
  spineShadow: true,

  // Duración de la animación al pasar página (milisegundos).
  flipTime: 900,

  // Zoom máximo (1 = tamaño ajustado a pantalla).
  maxZoom: 4,
};
