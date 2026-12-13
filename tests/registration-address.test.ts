import assert from 'node:assert/strict';
import test from 'node:test';
import {registrationAddressIssue} from '../lib/sellers/registration-address';
import {acceptedRegistrationTerms} from '../lib/sellers/registration-consent';

void test('submissions require a consistent pickup and usable return, without pins',()=>{
  const base={province:'Madhesh',district:'parsa',municipality:'Birgunj',pickupAddress:'Station Road, Ward 4',returnAddress:'Station Road, Ward 4'};
  const issue=(patch:Partial<typeof base>)=>registrationAddressIssue(key=>({...base,...patch})[key])?.field;
  assert.equal(issue({}),undefined);
  assert.equal(issue({province:'Bagmati'}),'district');
  assert.equal(issue({municipality:'Pokhara'}),'municipality');
  assert.equal(issue({pickupAddress:'  '}),'pickupAddress');
  assert.equal(issue({pickupAddress:'Birgunj, Parsa, Madhesh'}),'pickupAddress');
  assert.equal(issue({returnAddress:''}),'returnAddress');
  assert.equal(issue({returnAddress:'Pokhara, Kaski, Gandaki'}),'returnAddress');
  assert.equal(issue({returnAddress:'Lakeside Road, Pokhara, Kaski, Gandaki'}),undefined);
});

void test('a submitted acceptance counts only for the matching route, version and terms',()=>{
  const answers={hasBusinessTaxRegistration:['no'],managedAgreementAccepted:['yes'],managedAgreementVersion:['v2'],managedAgreementContext:['current'],applicationAcknowledgement:['yes']};
  const terms={version:'v2',context:'current'};
  assert.ok(acceptedRegistrationTerms(answers,terms));
  assert.ok(!acceptedRegistrationTerms(answers,{...terms,context:'changed'}));
  assert.ok(!acceptedRegistrationTerms(answers,{...terms,version:'v3'}));
  assert.ok(!acceptedRegistrationTerms({...answers,managedAgreementAccepted:[]},terms));
  assert.ok(!acceptedRegistrationTerms({...answers,hasBusinessTaxRegistration:['yes']},terms));
});
