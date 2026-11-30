"use client";
/* The Hub's WhatsApp page. The inbox itself lives in
   components/whatsapp/Inbox.tsx so the employee portal (/me) can show the
   very same inbox in its WhatsApp tab (30 Nov 2026). */
import Inbox from "@/components/whatsapp/Inbox";

export default function WhatsAppPage() {
  return <Inbox />;
}
