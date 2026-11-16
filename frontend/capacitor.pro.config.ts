import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.alliancecolis.pro",
  appName: "Alliance Colis Professionnelle",
  webDir: "dist",
  android: {
    path: "android-pro",
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
