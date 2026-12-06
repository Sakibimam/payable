import { parseAbi, type Address } from 'viem'
import { sepolia } from 'viem/chains'
import { addEnsContracts } from '@ensdomains/ensjs'

// ENSv2 Sepolia deployment, read from @ensdomains/ensjs 5.4.0 (the ENS-maintained address book).
const c = addEnsContracts(sepolia).contracts
export const ENS_V2 = {
  universalResolver: c.ensUniversalResolver.address as Address,
  ethRegistrar: c.ensEthRegistrar.address as Address,
  registry: c.ensRegistry.address as Address,
  permissionedResolverImpl: c.ensPermissionedResolverImpl.address as Address,
  verifiableFactory: c.ensVerifiableFactory.address as Address,
  rentPriceOracle: c.ensStandardRentPriceOracle.address as Address,
  usdc: c.usdc.address as Address, // ENS registrar payment token on Sepolia
} as const

// PermissionedResolverLib role bits (one nybble per role; admin roles are << 128).
export const ROLE_SET_ADDRESS = 1n << 0n
export const ROLE_SET_TEXT = 1n << 4n
export const ROLE_SET_DATA = 1n << 24n
export const RESOLVER_ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111n

export const universalResolverAbi = parseAbi([
  'function resolve(bytes name, bytes data) view returns (bytes, address)',
  'function findResolver(bytes name) view returns (address, bytes32, uint256)',
  'error ResolverNotFound(bytes name)',
  'error ResolverNotContract(bytes name, address resolver)',
  'error ResolverError(bytes errorData)',
  'error UnsupportedResolverProfile(bytes4 selector)',
])

export const profileAbi = parseAbi([
  'function data(bytes32 node, string key) view returns (bytes)',
  'function addr(bytes32 node) view returns (address)',
  'function text(bytes32 node, string key) view returns (string)',
])

export const permissionedResolverAbi = parseAbi([
  'function setData(bytes name, string key, bytes value)',
  'function setText(bytes name, string key, string value)',
  'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
  'function multicall(bytes[] data) returns (bytes[])',
  'function grantSetterRoles(bytes setter, address account) returns (bool)',
  'function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)',
  'function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)',
  'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)',
  'function supportsInterface(bytes4 interfaceId) view returns (bool)',
])

export const verifiableFactoryAbi = parseAbi([
  'function deployProxy(address implementation, uint256 salt, bytes data) returns (address)',
  'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)',
])

export const ethRegistrarAbi = parseAbi([
  'function isAvailable(string label) view returns (bool)',
  'function commit(bytes32 commitment)',
  'function commitments(bytes32 commitment) view returns (uint64)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function MIN_COMMITMENT_AGE() view returns (uint64)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256 tokenId)',
])

export const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function mint(address to, uint256 amount)',
])
