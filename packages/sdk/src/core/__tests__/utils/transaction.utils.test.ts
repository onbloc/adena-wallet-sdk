import { TransactionBuilder } from '../../utils/transaction.utils';

describe('TransactionBuilder.fee', () => {
  it.each([0, -1, NaN, Infinity, -Infinity])('rejects %s', (amount) => {
    expect(() => TransactionBuilder.create().fee(amount, 'ugnot')).toThrow(
      'Transaction fee must be a positive finite amount'
    );
  });
});
