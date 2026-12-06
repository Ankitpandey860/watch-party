import { createFileRoute } from "@tanstack/react-router";
import { LandingPage } from "../pages/Landing/LandingPage";
import { HOME_DESCRIPTION, HOME_TITLE, publicPageHead } from "../lib/seo";

export const Route = createFileRoute("/")({
  head: () => publicPageHead({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: "/" }),
  component: LandingPage,
});
