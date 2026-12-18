import { loadEnv } from "../../config/env.js";

export function normalizeGhanaPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+233")) {
    return digits.slice(1);
  }
  if (digits.startsWith("233")) {
    return digits;
  }
  if (digits.startsWith("0") && digits.length >= 10) {
    return `233${digits.slice(1)}`;
  }
  return digits.replace(/^\+/, "");
}

export async function sendSmsViaMnotify(
  phone: string,
  message: string,
): Promise<{ sent: boolean; recipient: string; error?: string }> {
  const env = loadEnv();
  const recipient = normalizeGhanaPhone(phone);

  if (!recipient || recipient.length < 9) {
    return { sent: false, recipient, error: "Invalid phone number" };
  }

  if (!env.MNOTIFY_API_KEY) {
    return { sent: false, recipient, error: "MNOTIFY_API_KEY is not configured" };
  }

  try {
    const url = `https://api.mnotify.com/api/sms/quick?key=${encodeURIComponent(env.MNOTIFY_API_KEY)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: [recipient],
        sender: env.MNOTIFY_SENDER_ID,
        message,
        is_schedule: "false",
        schedule_date: "",
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { sent: false, recipient, error: `MNotify HTTP ${res.status}: ${text.slice(0, 120)}` };
    }

    const body = (await res.json().catch(() => null)) as { status?: string; message?: string } | null;
    if (body?.status && body.status.toLowerCase() === "error") {
      return { sent: false, recipient, error: body.message ?? "MNotify returned error" };
    }

    return { sent: true, recipient };
  } catch (err) {
    return {
      sent: false,
      recipient,
      error: err instanceof Error ? err.message : "Failed to reach MNotify API",
    };
  }
}
