using System.Runtime.CompilerServices;
#if NET8_0_OR_GREATER
using System.Security.Cryptography;
#endif

namespace StellarTags.WebhookVerify
{
    internal static class ConstantTime
    {
        /// <summary>
        /// Compares two byte arrays in fixed time to mitigate timing side-channel attacks.
        /// Uses <c>CryptographicOperations.FixedTimeEquals</c> on .NET 8+.
        /// On .NET Standard 2.0, where <c>CryptographicOperations.FixedTimeEquals</c> is unavailable,
        /// falls back to a best-effort non-inlined, unoptimized XOR-accumulator loop modeled on
        /// <c>dotnet/runtime</c>; note that managed JIT/CPU execution on legacy runtimes cannot
        /// formally guarantee strict hardware constant-time behavior.
        /// </summary>
        internal static bool FixedTimeEquals(byte[] left, byte[] right)
        {
#if NET8_0_OR_GREATER
            if (left is null || right is null)
            {
                return false;
            }

            return CryptographicOperations.FixedTimeEquals(left, right);
#else
            return FixedTimeEqualsFallback(left, right);
#endif
        }

        [MethodImpl(MethodImplOptions.NoInlining | MethodImplOptions.NoOptimization)]
        internal static bool FixedTimeEqualsFallback(byte[] left, byte[] right)
        {
            if (left is null || right is null || left.Length != right.Length)
            {
                return false;
            }

            int accum = 0;
            for (int i = 0; i < left.Length; i++)
            {
                accum |= left[i] ^ right[i];
            }

            return accum == 0;
        }
    }
}
