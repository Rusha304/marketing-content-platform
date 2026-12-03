import type { DesiredAction } from "@/lib/campaigns/model";
import { sentence, type Words } from "@/lib/ai/mock-words/types";

/**
 * Spanish copy: tú for everyday posts, usted when formal. Intl writes the
 * amounts ("1299 €", "129.999,50 €") and dates ("31 de marzo de 2027"), and
 * a discount has a space before its sign, as Spanish style asks ("20 %").
 */

const ES_CTA: Record<DesiredAction, string> = {
  buy: "Compra ahora",
  book: "Reserva ahora",
  quote: "Pide tu presupuesto",
  visit: "Ven a visitarnos",
  contact: "Escríbenos",
  learn_more: "Más información",
  sign_up: "Regístrate hoy",
};

const ES_CTA_FORMAL: Record<DesiredAction, string> = {
  buy: "Haga su pedido hoy",
  book: "Reserve su plaza",
  quote: "Solicite un presupuesto",
  visit: "Le esperamos",
  contact: "Póngase en contacto con nosotros",
  learn_more: "Descubra más",
  sign_up: "Regístrese hoy",
};

export const ES: Words = {
  objective: { promotion: "Promoción", launch: "Lanzamiento", event: "Evento", awareness: "Notoriedad de marca" },
  headline: { promotion: "Una oferta especial", launch: "Algo nuevo", event: "Te invitamos", awareness: "Conócenos" },
  hook(objective, name, formal) {
    if (formal) {
      return {
        promotion: `Nos complace presentarle ${name}.`,
        launch: `Tenemos el placer de presentarle ${name}.`,
        event: `Le invitamos cordialmente a ${name}.`,
        awareness: `Le presentamos ${name}.`,
      }[objective];
    }
    return {
      promotion: `${name}: ¡no te lo pierdas!`,
      launch: `Te presentamos ${name}.`,
      event: `¡Te esperamos en ${name}!`,
      awareness: `Conoce ${name}.`,
    }[objective];
  },
  cta: (action, formal) => (formal ? ES_CTA_FORMAL : ES_CTA)[action],
  ctaLine: (cta, formal) => (formal ? `${cta}.` : `¡${cta}!`),
  // No full stop after a link: it would read as part of the address.
  ctaAt: (cta, link) => `${cta} en ${link}`,
  keyMessage: (text) => sentence(text),
  line(slot, value, subject, amount, objective, { formal, short }) {
    const event = objective === "event";
    switch (slot) {
      case "price":
        return sentence(subject ? `${subject}${short ? "" : ":"} ${value}` : `Precio: ${value}`);
      case "discount":
        if (!amount) return sentence(subject ? `${subject}: ${value}` : `Descuento: ${value}`);
        if (formal && !short) return sentence(subject ? `${subject}: descuento del ${value}` : `Se aplica un descuento del ${value}`);
        return sentence(subject ? `${subject}: ${value} de descuento` : `Ahorra un ${value}`);
      case "promo_start_date":
        if (short) return sentence(`Desde el ${value}`);
        if (event) return sentence(formal ? `El evento se celebra el ${value}` : `Te esperamos el ${value}`);
        return sentence(formal ? `La oferta comienza el ${value}` : `Empieza el ${value}`);
      case "promo_end_date":
        if (short) return sentence(`Hasta el ${value}`);
        if (event) return sentence(formal ? `El evento se celebra hasta el ${value}` : `Hasta el ${value}`);
        return sentence(formal ? `La oferta es válida hasta el ${value}` : `La oferta termina el ${value}`);
      case "feature":
        return sentence(subject ? `${subject}: ${value}` : short ? value : `${formal ? "Lo más destacado" : "Novedades"}: ${value}`);
      case "location":
        return sentence(short ? `En ${value}` : formal ? `Dirección: ${value}` : event ? `Dónde: ${value}` : `Encuéntranos en ${value}`);
      case "hours":
        return sentence(`${short ? "Horario" : "Horario de apertura"}: ${value}`);
      case "contact":
        // No full stop: it would run into an email address or a phone number.
        return short ? value : `${formal ? "Consultas" : "Contacto"}: ${value}`;
      case "terms":
        return sentence(`${formal && !short ? "Términos y condiciones" : "Condiciones"}: ${value}`);
      case "other":
        return sentence(subject ? `${subject}: ${value}` : value);
    }
  },
  details: "Los detalles",
  reason: {
    price: "Ninguna fuente indica un precio o un descuento.",
    discount: "Ninguna fuente indica el descuento.",
    promo_start_date: "Ninguna fuente indica la fecha de inicio.",
    promo_end_date: "Ninguna fuente indica la fecha de fin.",
    feature: "Ninguna fuente describe la novedad.",
    terms: "Ninguna fuente indica las condiciones de la oferta.",
    contact: "Ninguna fuente indica cómo contactar, y la campaña no tiene enlace.",
    location: "Ninguna fuente indica la ubicación.",
    hours: "Ninguna fuente indica el horario.",
    link: "La campaña no tiene un enlace al que dirigir a la gente.",
  },
  discount: (percent, locale) => new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(percent / 100),
};
