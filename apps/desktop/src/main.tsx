import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

// No StrictMode: its double-mounted effects would start the engine twice.
ReactDOM.createRoot(document.getElementById("root")!).render(<App />);
