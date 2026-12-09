// Sends one email with attachments through the provider the guest emails use:
// Postmark by default, SendGrid when GUEST_EMAIL_PROVIDER=sendgrid.
export type EmailAttachment = { name: string; base64: string; contentType: string };
export type OutgoingEmail = { to: string[]; replyTo?: string | null; subject: string; html: string; text: string; attachments?: EmailAttachment[] };

export class EmailRejected extends Error {}

export async function sendEmail(email: OutgoingEmail, fetcher: typeof fetch = fetch): Promise<void> {
  const sender = Deno.env.get('POSTMARK_FROM_EMAIL') || 'support@60secondsapp.io';
  const attachments = email.attachments || [];
  if (Deno.env.get('GUEST_EMAIL_PROVIDER') === 'sendgrid') {
    const response = await fetcher('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${Deno.env.get('SENDGRID_API_KEY')}` },
      body: JSON.stringify({
        personalizations: email.to.map(address => ({ to: [{ email: address }] })), // recipients don't see each other
        from: { email: sender, name: '60seconds' }, ...(email.replyTo ? { reply_to: { email: email.replyTo } } : {}),
        subject: email.subject,
        content: [{ type: 'text/plain', value: email.text }, { type: 'text/html', value: email.html }],
        attachments: attachments.map(a => ({ filename: a.name, content: a.base64, type: a.contentType, disposition: 'attachment' })),
      }),
    });
    if (!response.ok) throw new (response.status < 500 ? EmailRejected : Error)(`Email delivery failed (${response.status})`);
    return;
  }
  const messages = email.to.map(address => ({
    From: `60seconds <${sender}>`, To: address, ...(email.replyTo ? { ReplyTo: email.replyTo } : {}),
    Subject: email.subject, HtmlBody: email.html, TextBody: email.text, MessageStream: 'outbound',
    Attachments: attachments.map(a => ({ Name: a.name, Content: a.base64, ContentType: a.contentType })),
  }));
  const response = await fetcher('https://api.postmarkapp.com/email/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Postmark-Server-Token': Deno.env.get('POSTMARK_API_KEY')! },
    body: JSON.stringify(messages),
  });
  const result = await response.json().catch(() => null);
  const failed = !response.ok || !Array.isArray(result) || result.some((r: { ErrorCode?: number }) => r?.ErrorCode);
  if (failed) throw new (response.status < 500 ? EmailRejected : Error)(`Email delivery failed (${response.status})`);
}
