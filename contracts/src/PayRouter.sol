// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title PayRouter
/// @notice The only contract a Bloxchain payer account may call. It pulls tokenIn from the account,
///         converts it on a Uniswap v4 pool into the token the payee asked for, and delivers it to the
///         payee in the same transaction. pay() is bounded by cap per payment and by dailyCap per UTC day
///         (the agent may run it at once, but never more than dailyCap in total); payHeld() is bounded by
///         heldMax and is only reachable through the account's time lock, so it waits for the owner.
contract PayRouter is IUnlockCallback {
    struct PayParams {
        bytes32 node;
        address recipient;
        address tokenOut;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
        uint256 amountIn;
        uint256 minAmountOut;
    }

    IPoolManager public immutable poolManager;
    address public immutable account;
    address public immutable tokenIn;
    uint256 public immutable cap;
    uint256 public immutable heldMax;
    uint256 public immutable dailyCap;

    /// UTC day (block.timestamp / 1 days) that spentToday belongs to.
    uint256 public spentDay;
    /// tokenIn moved by pay() during spentDay.
    uint256 public spentToday;

    event Paid(
        bytes32 indexed node,
        address indexed recipient,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        bool held
    );

    error NotAccount();
    error NotPoolManager();
    error ZeroRecipient();
    error OverLimit(uint256 amountIn, uint256 limit);
    error OverDailyLimit(uint256 spentToday, uint256 amountIn, uint256 dailyCap);
    error Slippage(uint256 amountOut, uint256 minAmountOut);

    constructor(address poolManager_, address account_, address tokenIn_, uint256 cap_, uint256 heldMax_, uint256 dailyCap_) {
        poolManager = IPoolManager(poolManager_);
        account = account_;
        tokenIn = tokenIn_;
        cap = cap_;
        heldMax = heldMax_;
        dailyCap = dailyCap_;
    }

    modifier onlyAccount() {
        if (msg.sender != account) revert NotAccount();
        _;
    }

    function pay(PayParams calldata p) external onlyAccount returns (uint256 amountOut) {
        if (p.amountIn > cap) revert OverLimit(p.amountIn, cap);
        uint256 today = block.timestamp / 1 days;
        uint256 spent = today == spentDay ? spentToday : 0;
        if (spent + p.amountIn > dailyCap) revert OverDailyLimit(spent, p.amountIn, dailyCap);
        spentDay = today;
        spentToday = spent + p.amountIn;
        return _pay(p, false);
    }

    /// What pay() may still move today before the owner has to approve.
    function remainingToday() external view returns (uint256) {
        uint256 spent = block.timestamp / 1 days == spentDay ? spentToday : 0;
        return spent >= dailyCap ? 0 : dailyCap - spent;
    }

    function payHeld(PayParams calldata p) external onlyAccount returns (uint256 amountOut) {
        if (p.amountIn > heldMax) revert OverLimit(p.amountIn, heldMax);
        return _pay(p, true);
    }

    function _pay(PayParams calldata p, bool held) internal returns (uint256 amountOut) {
        if (p.recipient == address(0)) revert ZeroRecipient();
        uint256 spent = p.amountIn;
        if (p.tokenOut == tokenIn) {
            _transferFrom(account, p.recipient, p.amountIn);
            amountOut = p.amountIn;
        } else {
            _transferFrom(account, address(this), p.amountIn);
            (spent, amountOut) = abi.decode(poolManager.unlock(abi.encode(p)), (uint256, uint256));
            // A swap that hits the pool's price limit consumes less than amountIn: return the rest.
            if (spent < p.amountIn) _transfer(account, p.amountIn - spent);
        }
        if (amountOut < p.minAmountOut) revert Slippage(amountOut, p.minAmountOut);
        emit Paid(p.node, p.recipient, p.tokenOut, spent, amountOut, held);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        PayParams memory p = abi.decode(data, (PayParams));

        bool zeroForOne = tokenIn < p.tokenOut;
        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(zeroForOne ? tokenIn : p.tokenOut),
            currency1: Currency.wrap(zeroForOne ? p.tokenOut : tokenIn),
            fee: p.fee,
            tickSpacing: p.tickSpacing,
            hooks: IHooks(p.hooks)
        });
        BalanceDelta delta = poolManager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(p.amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        int128 d0 = BalanceDeltaLibrary.amount0(delta);
        int128 d1 = BalanceDeltaLibrary.amount1(delta);
        uint256 owed = uint256(uint128(-(zeroForOne ? d0 : d1)));
        uint256 out = uint256(uint128(zeroForOne ? d1 : d0));

        poolManager.sync(Currency.wrap(tokenIn));
        _transfer(address(poolManager), owed);
        poolManager.settle();
        poolManager.take(Currency.wrap(p.tokenOut), p.recipient, out);
        return abi.encode(owed, out);
    }

    function _transfer(address to, uint256 amount) private {
        (bool ok, bytes memory ret) = tokenIn.call(abi.encodeCall(IERC20.transfer, (to, amount)));
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "transfer");
    }

    function _transferFrom(address from, address to, uint256 amount) private {
        (bool ok, bytes memory ret) = tokenIn.call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "transferFrom");
    }
}
