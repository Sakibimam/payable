#!/usr/bin/env bash
# Proves each PayRouter fork test can fail: remove the guard it covers, expect red, restore.
set -uo pipefail
cd "$(dirname "$0")"
export FOUNDRY_DISABLE_NIGHTLY_WARNING=1
SRC=src/PayRouter.sol
cp "$SRC" /tmp/PayRouter.sol.orig
trap 'cp /tmp/PayRouter.sol.orig "$SRC"' EXIT
fail=0
mutate() { # name, perl substitution, test regex
  cp /tmp/PayRouter.sol.orig "$SRC"
  perl -0pi -e "$2" "$SRC"
  if cmp -s "$SRC" /tmp/PayRouter.sol.orig; then echo "MUTATION $1: pattern not found"; fail=1; return; fi
  if forge test --match-test "$3" >/dev/null 2>&1; then echo "MUTATION $1: tests still GREEN (check cannot fail)"; fail=1
  else echo "MUTATION $1: red as expected ($3)"; fi
}
mutate cap        's/if \(p\.amountIn > cap\) revert OverLimit\(p\.amountIn, cap\);//'            'test_overCapReverts'
mutate heldMax    's/if \(p\.amountIn > heldMax\) revert OverLimit\(p\.amountIn, heldMax\);//'    'test_payHeldOverHeldMaxReverts'
mutate onlyAccount 's/if \(msg\.sender != account\) revert NotAccount\(\);//'                      'test_nonAccountReverts'
mutate slippage   's/if \(amountOut < p\.minAmountOut\) revert Slippage\(amountOut, p\.minAmountOut\);//' 'test_slippageReverts'
mutate recipient  's/poolManager\.take\(Currency\.wrap\(p\.tokenOut\), p\.recipient, out\)/poolManager.take(Currency.wrap(p.tokenOut), account, out)/' 'test_payDeliversWETH|test_nativeDeliversETH'
mutate sameToken  's/_transferFrom\(account, p\.recipient, p\.amountIn\);/_transferFrom(account, address(this), p.amountIn);/' 'test_sameTokenTransfersDirectly'
mutate zeroRecip  's/if \(p\.recipient == address\(0\)\) revert ZeroRecipient\(\);//'            'test_zeroRecipientReverts'
mutate poolMgr    's/if \(msg\.sender != address\(poolManager\)\) revert NotPoolManager\(\);//'   'test_unlockCallbackOnlyPoolManager'
mutate heldFlag   's/return _pay\(p, true\);/return _pay(p, false);/'                                  'test_payHeldAllowsAboveCapUpToHeldMax'
cp /tmp/PayRouter.sol.orig "$SRC"
forge test >/dev/null 2>&1 && echo "RESTORED: all green" || { echo "RESTORED: suite red"; fail=1; }
exit $fail
