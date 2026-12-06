// Frozen interface between modules. contracts/src/PayRouter.sol must compile to exactly this
// surface (contracts module asserts it). Changes go through the lead.
const payParams = [
  { name: 'node', type: 'bytes32' }, // ENS namehash of the payee name (audit link to the ENSIP-31 record)
  { name: 'recipient', type: 'address' },
  { name: 'tokenOut', type: 'address' },
  { name: 'fee', type: 'uint24' },
  { name: 'tickSpacing', type: 'int24' },
  { name: 'hooks', type: 'address' },
  { name: 'amountIn', type: 'uint256' },
  { name: 'minAmountOut', type: 'uint256' },
] as const

export const payRouterAbi = [
  {
    type: 'constructor',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'poolManager_', type: 'address' },
      { name: 'account_', type: 'address' },
      { name: 'tokenIn_', type: 'address' },
      { name: 'cap_', type: 'uint256' },
      { name: 'heldMax_', type: 'uint256' },
      { name: 'dailyCap_', type: 'uint256' },
    ],
  },
  { type: 'function', name: 'pay', stateMutability: 'nonpayable', inputs: [{ name: 'p', type: 'tuple', components: payParams }], outputs: [{ name: 'amountOut', type: 'uint256' }] },
  { type: 'function', name: 'payHeld', stateMutability: 'nonpayable', inputs: [{ name: 'p', type: 'tuple', components: payParams }], outputs: [{ name: 'amountOut', type: 'uint256' }] },
  { type: 'function', name: 'unlockCallback', stateMutability: 'nonpayable', inputs: [{ name: 'data', type: 'bytes' }], outputs: [{ name: '', type: 'bytes' }] },
  { type: 'function', name: 'poolManager', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address' }] },
  { type: 'function', name: 'account', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address' }] },
  { type: 'function', name: 'tokenIn', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address' }] },
  { type: 'function', name: 'cap', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'heldMax', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'dailyCap', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'spentDay', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'spentToday', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'remainingToday', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
  {
    type: 'event',
    name: 'Paid',
    inputs: [
      { name: 'node', type: 'bytes32', indexed: true },
      { name: 'recipient', type: 'address', indexed: true },
      { name: 'tokenOut', type: 'address', indexed: true },
      { name: 'amountIn', type: 'uint256', indexed: false },
      { name: 'amountOut', type: 'uint256', indexed: false },
      { name: 'held', type: 'bool', indexed: false },
    ],
  },
  { type: 'error', name: 'NotAccount', inputs: [] },
  { type: 'error', name: 'NotPoolManager', inputs: [] },
  { type: 'error', name: 'ZeroRecipient', inputs: [] },
  { type: 'error', name: 'OverLimit', inputs: [{ name: 'amountIn', type: 'uint256' }, { name: 'limit', type: 'uint256' }] },
  { type: 'error', name: 'OverDailyLimit', inputs: [{ name: 'spentToday', type: 'uint256' }, { name: 'amountIn', type: 'uint256' }, { name: 'dailyCap', type: 'uint256' }] },
  { type: 'error', name: 'Slippage', inputs: [{ name: 'amountOut', type: 'uint256' }, { name: 'minAmountOut', type: 'uint256' }] },
] as const

export type PayParams = {
  node: `0x${string}`
  recipient: `0x${string}`
  tokenOut: `0x${string}`
  fee: number
  tickSpacing: number
  hooks: `0x${string}`
  amountIn: bigint
  minAmountOut: bigint
}
