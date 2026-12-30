// Keeps an error inside the part of the page where it happened. Without it, one error takes the whole screen away.
import React from "react";
import { useTranslation } from "react-i18next";
import { RotateCw } from "lucide-react";
import { refresh } from "../services/app";
import { isPageFile } from "../services/lazyPage";
import { PageLoading } from "./Loading";

// A page that fails on what it was given gets fresh information and one more try by itself, at most every ten seconds.
const AGAIN = 10000;

export function Problem({ title, text, onRetry }) {
  const { t } = useTranslation();
  return (
    <div className="ef-problem" role="alert">
      <b>{t(title)}</b>
      <span>{t(text)}</span>
      <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={onRetry}>
        <RotateCw size={14} aria-hidden="true" /> {t("Retry")}
      </button>
    </div>
  );
}

export default class Boundary extends React.Component {
  state = { error: null, mending: false };
  mended = 0;
  static getDerivedStateFromError = (error) => ({ error });
  componentDidUpdate(before) {
    if (this.state.error && before.at !== this.props.at) this.clear();
  }
  componentDidCatch(error, info) {
    console.error("EasyFIX page error at " + location.pathname, error, info.componentStack);
    if (isPageFile(error) || Date.now() - this.mended < AGAIN) return;
    this.mended = Date.now();
    this.setState({ mending: true });
    this.mend();
  }
  componentWillUnmount() {
    this.gone = true;
  }
  clear = () => this.setState({ error: null, mending: false });
  /** Fresh information first, then the page again. */
  mend = async () => {
    await Promise.race([Promise.resolve(refresh()).catch(() => {}), new Promise((done) => setTimeout(done, 6000))]);
    if (!this.gone && this.state.error) this.clear();
  };
  retry = () => {
    // The browser asks for a missing page file again only when the page is loaded anew.
    if (isPageFile(this.state.error)) return location.reload();
    this.mended = Date.now();
    this.setState({ mending: true });
    this.mend();
  };
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.quiet) return null;
    if (this.state.mending) return <PageLoading />;
    return <Problem title="This page could not be shown." text="Your information is safe. Try again, or open another page." onRetry={this.retry} />;
  }
}
