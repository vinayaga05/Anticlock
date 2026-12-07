declare module 'react-native-razorpay' {
  const RazorpayCheckout: {
    open(options: {
      key: string;
      order_id: string;
      amount: number;
      currency: string;
      name: string;
      description: string;
      theme?: { color: string };
    }): Promise<unknown>;
  };
  export default RazorpayCheckout;
}
