export interface Message {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** the same key sent twice delivers once (Resend honours it for 24 hours) */
  idempotencyKey: string;
}

export interface Mailer {
  send(message: Message): Promise<void>;
}

export class MailError extends Error {}

export function resendMailer(apiKey: string, from: string, fetchImpl: typeof fetch = fetch): Mailer {
  return {
    async send(m) {
      const res = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          "idempotency-key": m.idempotencyKey,
        },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, html: m.html, text: m.text }),
      });
      if (!res.ok) throw new MailError(`Resend returned HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    },
  };
}
