// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {PayRouter} from "../src/PayRouter.sol";

interface IERC20Like {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}

/// Runs against a live Sepolia fork: real Uniswap v4 PoolManager, real USDC/WETH pools.
contract PayRouterForkTest is Test {
    address constant POOL_MANAGER = 0xE03A1074c86CFeDd5C142C4F04F1a1536e203543;
    address constant USDC = 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;
    address constant WETH = 0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14;
    uint256 constant CAP = 5_000_000;
    uint256 constant HELD_MAX = 50_000_000;
    uint256 constant DAILY = 10_000_000;

    PayRouter router;
    address account = makeAddr("account");
    address payee = makeAddr("payee");
    bytes32 constant NODE = keccak256("alice.eth");

    event Paid(bytes32 indexed node, address indexed recipient, address indexed tokenOut, uint256 amountIn, uint256 amountOut, bool held);

    function setUp() public {
        vm.createSelectFork(vm.envOr("FORK_URL", string("https://ethereum-sepolia-rpc.publicnode.com")));
        router = new PayRouter(POOL_MANAGER, account, USDC, CAP, HELD_MAX, DAILY);
        deal(USDC, account, 100_000_000);
        vm.prank(account);
        IERC20Like(USDC).approve(address(router), type(uint256).max);
    }

    function _p(address tokenOut, uint256 amountIn, uint256 minOut) internal view returns (PayRouter.PayParams memory) {
        return PayRouter.PayParams({
            node: NODE,
            recipient: payee,
            tokenOut: tokenOut,
            fee: 3000,
            tickSpacing: 60,
            hooks: address(0),
            amountIn: amountIn,
            minAmountOut: minOut
        });
    }

    function test_payDeliversWETH() public {
        uint256 usdcBefore = IERC20Like(USDC).balanceOf(account);
        vm.prank(account);
        uint256 out = router.pay(_p(WETH, CAP, 1));
        assertGt(out, 0, "no WETH out");
        assertEq(IERC20Like(WETH).balanceOf(payee), out, "payee did not receive WETH");
        assertEq(usdcBefore - IERC20Like(USDC).balanceOf(account), CAP, "account not debited amountIn");
        assertEq(IERC20Like(USDC).balanceOf(address(router)), 0, "router kept USDC");
        assertEq(IERC20Like(WETH).balanceOf(address(router)), 0, "router kept WETH");
    }

    function test_payEmitsPaid() public {
        vm.expectEmit(true, true, true, false, address(router));
        emit Paid(NODE, payee, WETH, CAP, 0, false);
        vm.prank(account);
        router.pay(_p(WETH, CAP, 1));
    }

    function test_overCapReverts() public {
        vm.prank(account);
        vm.expectRevert(abi.encodeWithSelector(PayRouter.OverLimit.selector, CAP + 1, CAP));
        router.pay(_p(WETH, CAP + 1, 1));
    }

    function test_payHeldAllowsAboveCapUpToHeldMax() public {
        vm.prank(account);
        vm.expectEmit(true, true, true, true, address(router));
        emit Paid(NODE, payee, USDC, 25_000_000, 25_000_000, true);
        router.payHeld(_p(USDC, 25_000_000, 25_000_000));
        assertEq(IERC20Like(USDC).balanceOf(payee), 25_000_000);
    }

    function test_payHeldOverHeldMaxReverts() public {
        vm.prank(account);
        vm.expectRevert(abi.encodeWithSelector(PayRouter.OverLimit.selector, HELD_MAX + 1, HELD_MAX));
        router.payHeld(_p(USDC, HELD_MAX + 1, 0));
    }

    function test_nonAccountReverts() public {
        address stranger = makeAddr("stranger");
        deal(USDC, stranger, CAP);
        vm.prank(stranger);
        IERC20Like(USDC).approve(address(router), type(uint256).max);
        vm.prank(stranger);
        vm.expectRevert(PayRouter.NotAccount.selector);
        router.pay(_p(WETH, CAP, 1));
        vm.prank(stranger);
        vm.expectRevert(PayRouter.NotAccount.selector);
        router.payHeld(_p(WETH, CAP, 1));
    }

    function test_slippageReverts() public {
        vm.prank(account);
        vm.expectRevert();
        router.pay(_p(WETH, CAP, type(uint128).max));
        vm.prank(account);
        vm.expectRevert(abi.encodeWithSelector(PayRouter.Slippage.selector, CAP, CAP + 1));
        router.pay(_p(USDC, CAP, CAP + 1));
    }

    function test_sameTokenTransfersDirectly() public {
        uint256 before = IERC20Like(USDC).balanceOf(account);
        vm.prank(account);
        uint256 out = router.pay(_p(USDC, CAP, CAP));
        assertEq(out, CAP);
        assertEq(IERC20Like(USDC).balanceOf(payee), CAP, "payee did not receive USDC");
        assertEq(before - IERC20Like(USDC).balanceOf(account), CAP);
    }

    function test_nativeDeliversETH() public {
        uint256 before = payee.balance;
        vm.prank(account);
        uint256 out = router.pay(_p(address(0), CAP, 1));
        assertGt(out, 0);
        assertEq(payee.balance - before, out, "payee did not receive native ETH");
    }

    /// Splitting 30 USDC into six 5 USDC instant payments: the first two fit the 10 USDC day, the rest revert.
    function test_splitPaymentsStopAtDailyCap() public {
        for (uint256 i = 0; i < 2; i++) {
            vm.prank(account);
            router.pay(_p(USDC, CAP, CAP));
        }
        assertEq(router.remainingToday(), 0);
        for (uint256 i = 2; i < 6; i++) {
            vm.prank(account);
            vm.expectRevert(abi.encodeWithSelector(PayRouter.OverDailyLimit.selector, DAILY, CAP, DAILY));
            router.pay(_p(USDC, CAP, CAP));
        }
        assertEq(IERC20Like(USDC).balanceOf(payee), DAILY, "payee got more than the daily cap");
    }

    function test_dailyCapResetsNextDayAndHeldIsNotCounted() public {
        vm.startPrank(account);
        router.pay(_p(USDC, CAP, CAP));
        router.pay(_p(USDC, CAP, CAP));
        router.payHeld(_p(USDC, 20_000_000, 20_000_000)); // owner-approved: outside the agent's budget
        vm.expectRevert(abi.encodeWithSelector(PayRouter.OverDailyLimit.selector, DAILY, 1, DAILY));
        router.pay(_p(USDC, 1, 1));
        vm.warp(block.timestamp + 1 days);
        assertEq(router.remainingToday(), DAILY);
        router.pay(_p(USDC, CAP, CAP));
        vm.stopPrank();
        assertEq(router.remainingToday(), DAILY - CAP);
    }

    function test_zeroRecipientReverts() public {
        PayRouter.PayParams memory p = _p(WETH, CAP, 1);
        p.recipient = address(0);
        vm.prank(account);
        vm.expectRevert(PayRouter.ZeroRecipient.selector);
        router.pay(p);
    }

    function test_unlockCallbackOnlyPoolManager() public {
        vm.expectRevert(PayRouter.NotPoolManager.selector);
        router.unlockCallback(abi.encode(_p(WETH, CAP, 1)));
    }
}
