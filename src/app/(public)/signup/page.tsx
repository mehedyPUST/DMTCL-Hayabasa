import { permanentRedirect } from 'next/navigation';

export default function LegacySignUpRedirectPage() {
  permanentRedirect('/signup-and-agreement');
}
