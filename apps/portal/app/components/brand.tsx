export function Brand({
  name = "AnviOne",
  light = false,
}: {
  name?: string;
  light?: boolean;
}) {
  return (
    <span className={`brand ${light ? "brand-light" : ""}`}>
      <span className="brand-mark" aria-hidden="true">
        <svg
          width="28"
          height="28"
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="brand-logo-svg"
        >
          <defs>
            <linearGradient id="anviLogoA_left" x1="0%" y1="100%" x2="50%" y2="0%">
              <stop offset="0%" stopColor="#00b4d8" />
              <stop offset="60%" stopColor="#00d2ff" />
              <stop offset="100%" stopColor="#38bdf8" />
            </linearGradient>
            <linearGradient id="anviLogoA_right" x1="30%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#3b82f6" />
              <stop offset="50%" stopColor="#2563eb" />
              <stop offset="100%" stopColor="#1d4ed8" />
            </linearGradient>
          </defs>
          <path
            d="M16 3.5C17.1 3.5 18.1 4.1 18.7 5.1L28.3 22.3C29 23.5 28.6 25 27.4 25.7C26.9 26 26.3 26.1 25.7 26.1C24.8 26.1 24 25.6 23.5 24.8L20.2 19H11.8L8.5 24.8C8 25.6 7.2 26.1 6.3 26.1C5.7 26.1 5.1 26 4.6 25.7C3.4 25 3 23.5 3.7 22.3L13.3 5.1C13.9 4.1 14.9 3.5 16 3.5ZM16 10.5L13.2 15.5H18.8L16 10.5Z"
            fill="url(#anviLogoA_right)"
          />
          <path
            d="M16 3.5C14.9 3.5 13.9 4.1 13.3 5.1L3.7 22.3C3 23.5 3.4 25 4.6 25.7C5.1 26 5.7 26.1 6.3 26.1C7.2 26.1 8 25.6 8.5 24.8L11.8 19H15.5L13.2 15.5H18.8L16 10.5L14.5 7.8L16 3.5Z"
            fill="url(#anviLogoA_left)"
          />
        </svg>
      </span>
      <span className="brand-name">{name}</span>
    </span>
  );
}
