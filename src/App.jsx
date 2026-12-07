import { Navigate, Route, Routes } from "react-router-dom";
import { ADMIN_PATH } from "./app/adminRoute";
import Layout from "./components/layout/Layout";
import HomePage from "./features/home/HomePage";
import CameraPage from "./features/camera/CameraPage";
import AdminLayout from "./features/admin/AdminLayout";
import AdminSection from "./features/admin/AdminSectionReal";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/capture" element={<CameraPage />} />
      </Route>
      <Route path={ADMIN_PATH} element={<AdminLayout />}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path=":section" element={<AdminSection />} />
      </Route>
      <Route path="/admin/*" element={<Navigate to="/" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
