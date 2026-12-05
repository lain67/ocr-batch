import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

// NOTE: no <React.StrictMode> — its double effect invocation breaks
// AnimatePresence exit animations in motion (ghost stages stay mounted).
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<App />);
