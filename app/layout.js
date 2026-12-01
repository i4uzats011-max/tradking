import "./globals.css";

export const metadata = {
  title: "Cargo Tracker Agent — Delhivery & Bigship Live Monitor",
  description: "Automated shipment tracking dashboard backed by MongoDB and GitHub Actions",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
