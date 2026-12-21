/** Server-only: sends an email through Resend with optional cc and attachments (base64). */
export class EmailNotConfiguredError extends Error {
  constructor() {
    super("EMAIL_NOT_CONFIGURED");
  }
}

export async function sendCompanyEmail(input: {
  to: string[];
  cc?: string[];
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: { filename: string; content: string }[];
}): Promise<{ id: string }> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) throw new EmailNotConfiguredError();
  const from =
    process.env["CLIENT_MAIL_FROM"] ||
    process.env["POSTING_ORDER_FROM"] ||
    "Radiant Guard Services <onboarding@resend.dev>";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      from,
      to: input.to,
      ...(input.cc?.length ? { cc: input.cc } : {}),
      ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      subject: input.subject,
      html: input.html,
      ...(input.text ? { text: input.text } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    }),
  });
  const bodyText = await res.text();
  if (!res.ok) {
    console.error(`Resend send failed [${res.status}]: ${bodyText}`);
    // Test mode (no verified company domain) can only deliver to the account owner.
    if (res.status === 403 && /own email address|verify a domain/i.test(bodyText))
      throw new EmailNotConfiguredError();
    throw new Error(`The email provider refused the message [${res.status}].`);
  }
  try {
    return { id: (JSON.parse(bodyText) as { id?: string }).id ?? "" };
  } catch {
    return { id: "" };
  }
}
