import type { SignInProvider } from "@arena/game-client/access";
import { enabledProviders } from "../lib/sign-in-providers";

const PROVIDERS = enabledProviders(process.env.NEXT_PUBLIC_SIGN_IN_PROVIDERS);
const PROVIDER_NAMES: Record<SignInProvider, string> = { google: "Google", github: "GitHub" };

export const CAN_SIGN_IN = PROVIDERS.length > 0;

export function SignInButtons({ disabled, onSignIn }: { disabled: boolean; onSignIn: (provider: SignInProvider) => void }) {
  return (
    <div className="buttons">
      {PROVIDERS.map((provider) => (
        <button key={provider} type="button" className="button outline" disabled={disabled} onClick={() => onSignIn(provider)}>
          Sign in with {PROVIDER_NAMES[provider]}
        </button>
      ))}
    </div>
  );
}
