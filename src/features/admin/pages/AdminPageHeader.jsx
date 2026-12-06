export default function AdminPageHeader({ title, description }) {
  return (
    <header className="admin-heading">
      <p className="section-index">Snapora / Admin</p>
      <h1 id="admin-title">{title}</h1>
      <p>{description}</p>
    </header>
  );
}
