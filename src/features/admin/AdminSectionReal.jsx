import { useParams } from "react-router-dom";
import AdminDashboard from "./pages/AdminDashboard";
import AdminEvents from "./pages/AdminEvents";
import AdminGallery from "./pages/AdminGallery";
import AdminParticipants from "./pages/AdminParticipants";
import AdminQrCodes from "./pages/AdminQrCodes";
import AdminSettings from "./pages/AdminSettings";

const sections = {
  dashboard: AdminDashboard,
  events: AdminEvents,
  qr: AdminQrCodes,
  gallery: AdminGallery,
  participants: AdminParticipants,
  settings: AdminSettings,
};

export default function AdminSectionReal() {
  const { section } = useParams();
  const Page = sections[section];
  if (!Page) {
    return (
      <section className="admin-section">
        <h1>Page not found</h1>
        <p>This Admin destination does not exist.</p>
      </section>
    );
  }
  return <Page />;
}
