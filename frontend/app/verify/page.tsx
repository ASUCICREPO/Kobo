'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import KoboLogo from '../components/KoboLogo';
import OtpInput from '../components/OtpInput';

export default function VerifyPage() {
  const router = useRouter();
  const [otp, setOtp] = useState<string[]>(Array(6).fill(''));
  const [loading, setLoading] = useState(false);

  const handleVerify = () => {
    setLoading(true);
    // Stub — navigate to documents
    setTimeout(() => {
      router.push('/documents');
    }, 800);
  };

  const handleResend = () => {
    setOtp(Array(6).fill(''));
    console.log('Resend code requested');
  };

  return (
    <div className="min-h-screen bg-[#F7F7F7] dark:bg-[#0f172a] flex flex-col items-center justify-center px-4">
      <KoboLogo height={36} className="mb-8" />

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-8 w-full max-w-[400px]">
        <h1 className="text-2xl font-bold text-gray-900 mb-1">Verify your email</h1>
        <p className="text-sm text-gray-500 mb-6">Enter the 6-digit code sent to your email.</p>

        <div className="mb-6">
          <label className="block text-sm font-medium text-gray-700 mb-3">
            Verification code
          </label>
          <OtpInput value={otp} onChange={setOtp} length={6} />
        </div>

        <button
          onClick={handleVerify}
          disabled={loading || otp.some(d => !d)}
          className="w-full bg-[#4A8EDB] hover:bg-[#3b7cc9] disabled:opacity-60 text-white font-semibold py-3 rounded-lg transition-colors mb-4"
        >
          {loading ? 'Verifying...' : 'Verify code'}
        </button>

        <div className="text-center space-y-2">
          <button
            onClick={handleResend}
            className="text-sm text-[#4A8EDB] hover:underline"
          >
            Didn&apos;t receive a code? Resend code
          </button>
          <div>
            <Link href="/login" className="text-sm text-[#4A8EDB] hover:underline">
              Back to login
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
