import { SIGN_IN_PROVIDERS, type SignInProvider } from "@arena/game-client/access";

/** The providers in NEXT_PUBLIC_SIGN_IN_PROVIDERS ("google,github"). None: signing in is not offered. */
export function enabledProviders(setting: string | undefined): readonly SignInProvider[] {
  const wanted = (setting ?? "").split(",").map((name) => name.trim());
  return SIGN_IN_PROVIDERS.filter((provider) => wanted.includes(provider));
}
