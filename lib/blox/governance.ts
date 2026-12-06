import {
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  getAbiItem,
  keccak256,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem'
import { basicAccountAbi } from '@bloxchain/sdk/abi/BasicAccount'
import { payRouterAbi, type PayParams } from '../abi/payRouter'

// Browser-safe description of how the payer account is governed. Shared by read.ts (web, MCP),
// ops.ts (Node writes) and the setup script, so every layer derives the same selectors and hashes.

export const accountAbi = basicAccountAbi

const sel = (name: string) => toFunctionSelector(getAbiItem({ abi: accountAbi as any, name }) as any) as Hex

// GuardController handler selectors on the account (entry points the role grants reference).
export const HANDLER = {
  executeWithTimeLock: sel('executeWithTimeLock'),
  requestAndApproveExecution: sel('requestAndApproveExecution'),
  approveTimeLockExecutionWithMetaTx: sel('approveTimeLockExecutionWithMetaTx'),
  cancelTimeLockExecutionWithMetaTx: sel('cancelTimeLockExecutionWithMetaTx'),
  guardConfigBatchRequestAndApprove: sel('guardConfigBatchRequestAndApprove'),
  executeGuardConfigBatch: sel('executeGuardConfigBatch'),
  roleConfigBatchRequestAndApprove: sel('roleConfigBatchRequestAndApprove'),
  executeRoleConfigBatch: sel('executeRoleConfigBatch'),
} as const

// Execution selectors registered on the account by the setup batch.
export const PAY_SIGNATURE = 'pay((bytes32,address,address,uint24,int24,address,uint256,uint256))'
export const PAY_HELD_SIGNATURE = 'payHeld((bytes32,address,address,uint24,int24,address,uint256,uint256))'
export const APPROVE_SIGNATURE = 'approve(address,uint256)'
export const TRANSFER_SIGNATURE = 'transfer(address,uint256)' // registered by Bloxchain definitions, never whitelisted here

export const EXEC = {
  pay: toFunctionSelector(PAY_SIGNATURE) as Hex,
  payHeld: toFunctionSelector(PAY_HELD_SIGNATURE) as Hex,
  approve: toFunctionSelector(APPROVE_SIGNATURE) as Hex,
  transfer: toFunctionSelector(TRANSFER_SIGNATURE) as Hex,
} as const

export const OPERATION = {
  pay: 'PAYABLE_PAY',
  payHeld: 'PAYABLE_PAY_HELD',
  approve: 'PAYABLE_TOKEN_APPROVE',
  transfer: 'ERC20_TRANSFER', // Bloxchain's own schema name for transfer(address,uint256)
  roleConfigBatch: 'ROLE_CONFIG_BATCH',
  guardConfigBatch: 'CONTROLLER_CONFIG_BATCH',
} as const
export const opType = (name: string) => keccak256(toBytes(name))

export const AGENT_ROLE_NAME = 'PAYABLE_AGENT'
export const ROLE = {
  owner: keccak256(toBytes('OWNER_ROLE')),
  broadcaster: keccak256(toBytes('BROADCASTER_ROLE')),
  agent: keccak256(toBytes(AGENT_ROLE_NAME)),
} as const

// EngineBlox.TxAction
export const TxAction = {
  EXECUTE_TIME_DELAY_REQUEST: 0,
  EXECUTE_TIME_DELAY_APPROVE: 1,
  EXECUTE_TIME_DELAY_CANCEL: 2,
  SIGN_META_REQUEST_AND_APPROVE: 3,
  SIGN_META_APPROVE: 4,
  SIGN_META_CANCEL: 5,
  EXECUTE_META_REQUEST_AND_APPROVE: 6,
  EXECUTE_META_APPROVE: 7,
  EXECUTE_META_CANCEL: 8,
} as const
export const bitmap = (...actions: number[]) => actions.reduce((m, a) => m | (1 << a), 0)

// EngineBlox.TxStatus
export const TX_STATUS = ['UNDEFINED', 'PENDING', 'EXECUTING', 'PROCESSING_PAYMENT', 'CANCELLED', 'COMPLETED', 'FAILED'] as const

// Gas forwarded to the PayRouter call inside the account. EngineBlox runs the target with exactly this
// budget and records FAILED (without reverting the outer tx) when it runs out, so it carries headroom
// for Sepolia's repriced storage gas.
export const PAY_GAS_LIMIT = 1_500_000n

const payParamsType = (payRouterAbi.find((x) => x.type === 'function' && x.name === 'pay') as any).inputs[0]

export function encodePayParams(p: PayParams): Hex {
  return encodeAbiParameters([payParamsType], [p])
}

// Full calldata the account sends to PayRouter (what a direct call would look like).
export function payCalldata(fn: 'pay' | 'payHeld', p: PayParams): Hex {
  return encodeFunctionData({ abi: payRouterAbi, functionName: fn, args: [p] })
}

const PAY_PARAMS_FIELDS = ['node', 'recipient', 'tokenOut', 'fee', 'tickSpacing', 'hooks', 'amountIn', 'minAmountOut'] as const

export function decodePayParams(executionParams: Hex): PayParams {
  // executionParams is abi.encode(PayParams), the argument tuple without selector.
  const [t] = decodeAbiParameters([payParamsType], executionParams)
  const o: any = {}
  PAY_PARAMS_FIELDS.forEach((k) => (o[k] = (t as any)[k]))
  return { ...o, fee: Number(o.fee), tickSpacing: Number(o.tickSpacing) } as PayParams
}

// RuntimeRBAC / GuardController batch encoders (layouts from RuntimeRBACDefinitions / GuardControllerDefinitions).
const FUNCTION_PERMISSION = {
  type: 'tuple',
  components: [
    { name: 'functionSelector', type: 'bytes4' },
    { name: 'grantedActionsBitmap', type: 'uint16' },
    { name: 'handlerForSelectors', type: 'bytes4[]' },
  ],
} as const

export const RoleAction = { CREATE_ROLE: 0, REMOVE_ROLE: 1, ADD_WALLET: 2, REVOKE_WALLET: 3, ADD_FUNCTION_TO_ROLE: 4, REMOVE_FUNCTION_FROM_ROLE: 5 } as const
export const GuardAction = { ADD_TARGET_TO_WHITELIST: 0, REMOVE_TARGET_FROM_WHITELIST: 1, REGISTER_FUNCTION: 2, UNREGISTER_FUNCTION: 3 } as const
export type BatchAction = { actionType: number; data: Hex }

export const roleAction = {
  createRole: (name: string, maxWallets: bigint): BatchAction => ({
    actionType: RoleAction.CREATE_ROLE,
    data: encodeAbiParameters([{ type: 'string' }, { type: 'uint256' }], [name, maxWallets]),
  }),
  addWallet: (role: Hex, wallet: Address): BatchAction => ({
    actionType: RoleAction.ADD_WALLET,
    data: encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }], [role, wallet]),
  }),
  addFunction: (role: Hex, selector: Hex, actions: number[], handlerFor: Hex[] = [selector]): BatchAction => ({
    actionType: RoleAction.ADD_FUNCTION_TO_ROLE,
    data: encodeAbiParameters([{ type: 'bytes32' }, FUNCTION_PERMISSION], [
      role,
      { functionSelector: selector, grantedActionsBitmap: bitmap(...actions), handlerForSelectors: handlerFor },
    ]),
  }),
}

export const guardAction = {
  register: (signature: string, operationName: string, actions: number[]): BatchAction => ({
    actionType: GuardAction.REGISTER_FUNCTION,
    data: encodeAbiParameters([{ type: 'string' }, { type: 'string' }, { type: 'uint8[]' }], [signature, operationName, actions]),
  }),
  whitelist: (selector: Hex, target: Address): BatchAction => ({
    actionType: GuardAction.ADD_TARGET_TO_WHITELIST,
    data: encodeAbiParameters([{ type: 'bytes4' }, { type: 'address' }], [selector, target]),
  }),
  unwhitelist: (selector: Hex, target: Address): BatchAction => ({
    actionType: GuardAction.REMOVE_TARGET_FROM_WHITELIST,
    data: encodeAbiParameters([{ type: 'bytes4' }, { type: 'address' }], [selector, target]),
  }),
}

export type MetaTransaction = {
  txRecord: any
  params: {
    chainId: bigint
    nonce: bigint
    handlerContract: Address
    handlerSelector: Hex
    action: number
    deadline: bigint
    maxGasPrice: bigint
    signer: Address
  }
  message: Hex
  signature: Hex
  data: Hex
}

// Unsigned meta-transaction approving or cancelling an existing time-locked request, built by the
// account itself (nonce and digest come from chain state). message is the EIP-712 digest the signer signs.
export async function buildDecisionMetaTx(
  client: { readContract: (args: any) => Promise<any> },
  account: Address,
  txId: bigint,
  action: 'approve' | 'cancel',
  signer: Address,
  ttlSec = 3600n,
): Promise<MetaTransaction> {
  const handler = action === 'approve' ? HANDLER.approveTimeLockExecutionWithMetaTx : HANDLER.cancelTimeLockExecutionWithMetaTx
  const signAction = action === 'approve' ? TxAction.SIGN_META_APPROVE : TxAction.SIGN_META_CANCEL
  const mp = await client.readContract({
    address: account,
    abi: accountAbi,
    functionName: 'createMetaTxParams',
    args: [account, handler, signAction, ttlSec, 0n, signer],
  })
  return client.readContract({
    address: account,
    abi: accountAbi,
    functionName: 'generateUnsignedMetaTransactionForExisting',
    args: [txId, mp],
    account: signer,
  })
}

export function encodeBatch(actions: BatchAction[]): Hex {
  return encodeAbiParameters(
    [{ type: 'tuple[]', components: [{ name: 'actionType', type: 'uint8' }, { name: 'data', type: 'bytes' }] }],
    [actions],
  )
}
