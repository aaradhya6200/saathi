import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy" };

// Needed for the WhatsApp Business Platform (Meta requires a public privacy policy URL).
export default function PrivacyPage() {
  return (
    <main className="page">
      <div className="wrap prose" style={{ maxWidth: 760 }}>
        <div className="head">
          <span className="eyebrow">Privacy</span>
          <h1>Privacy policy</h1>
          <p className="muted">Last updated: 30 November 2026</p>
        </div>

        <h2>Who we are</h2>
        <p>Saathi lets families in Hyderabad book a verified helper by the hour. This policy explains what we collect when you use our website or message us on WhatsApp, and how we use it.</p>

        <h2>What we collect</h2>
        <ul>
          <li><b>Booking details:</b> your name, phone number, who the help is for, your address and, if you share it, your location pin, the date, time and the services you ask for.</li>
          <li><b>Messages:</b> what you type or say to our assistant on the website or on WhatsApp, including voice notes, so we can understand your request.</li>
          <li><b>Helper applications:</b> name, phone number, area, languages, availability and the work you can do.</li>
          <li><b>Basic technical data:</b> your IP address, used only to stop spam and abuse.</li>
        </ul>

        <h2>How we use it</h2>
        <ul>
          <li>To arrange your booking, match you with a nearby Saathi and send you updates, including on WhatsApp.</li>
          <li>To share your name, address and booking details with the Saathi assigned to you.</li>
          <li>To bill you for the time used and purchases made.</li>
        </ul>
        <p>We do not sell your data and we do not use it for advertising.</p>

        <h2>Services we use</h2>
        <ul>
          <li><b>WhatsApp (Meta):</b> to receive and send messages when you contact us on WhatsApp.</li>
          <li><b>AI processing (Groq):</b> the text or voice note of your request is sent to process it into a booking suggestion. Your phone number is not sent.</li>
          <li><b>Hosting and database:</b> Amazon Web Services and Neon store the site and your booking records.</li>
        </ul>

        <h2>How long we keep it</h2>
        <p>Booking records are kept for as long as needed for service, billing and safety, and for up to 3 years. WhatsApp conversation state is kept for 24 hours.</p>

        <h2>Your choices</h2>
        <p>You can ask us to see, correct or delete your data at any time. Message us on WhatsApp or reply to any booking message, and we will act on it within 30 days. On WhatsApp, reply <b>cancel</b> at any time to stop a booking conversation.</p>

        <h2>Contact</h2>
        <p>Questions about this policy: message Saathi on WhatsApp, or use the contact details on our website.</p>
      </div>
    </main>
  );
}
