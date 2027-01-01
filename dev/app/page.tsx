"use client";

import { Studio } from "../../ui";
import pkg from "../../package.json";

export default function CommunityStudio() {
  return (
    <Studio
      config={{
        endpoint: "/api/studio",
        brand: "Quipu Community",
        multiConnection: true,
        version: pkg.version,
      }}
    />
  );
}
