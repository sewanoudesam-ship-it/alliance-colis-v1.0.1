type Props = {
  onLogout?: () => void;
};

export default function NotFoundScreen({ onLogout }: Props) {
  return (
    <div className="ac-auth" style={{ background: "#0F0B1C" }}>
      <div className="ac-auth__card ac-text-center">
        <div style={{ fontSize: 40, fontWeight: 800, marginBottom: 10 }}>404</div>
        <h1 className="ac-auth__title">Page introuvable</h1>
        <p className="ac-text-sm ac-mb-8">Cette page n’est pas disponible dans cet environnement.</p>
        {onLogout && <button className="ac-btn ac-btn--outline" onClick={onLogout}>Se déconnecter</button>}
        <button className="ac-btn ac-btn--outline ac-mt-8" onClick={() => { window.location.href = "/" }}>
          Retour à l’accueil
        </button>
      </div>
    </div>
  );
}
