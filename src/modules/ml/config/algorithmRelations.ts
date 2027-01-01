export type MLRoute =
  | 'chance-events'
  | 'expectation'
  | 'variance'
  | 'linear-regression'
  | 'polynomial-regression'
  | 'logistic-regression'
  | 'anomaly-detection'
  | 'decision-tree'
  | 'ensemble-models'
  | 'knn'
  | 'k-means'
  | 'gmm'
  | 'dbscan'
  | 'hierarchical-clustering'
  | 'gradient-descent'
  | 'minmax-scaler'
  | 'standard-scaler'
  | 'regularization'
  | 'pca'
  | 'tsne'
  | 'time-series-forecasting'
  | 'cnn-playground'
  | 'autoencoder-playground'
  | 'lstm-playground'
  | 'neural-network-playground'

export interface RelatedAlgorithm {
  name: string
  route: MLRoute
  category: string
}

export const mlAlgorithmRelations: Record<MLRoute, RelatedAlgorithm[]> = {
  'chance-events': [
    {
      name: 'Expectation',
      route: 'expectation',
      category: 'Probability',
    },
    {
      name: 'Linear Regression',
      route: 'linear-regression',
      category: 'Regression',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
  ],
  expectation: [
    {
      name: 'Variance',
      route: 'variance',
      category: 'Probability',
    },
    {
      name: 'Chance Events',
      route: 'chance-events',
      category: 'Probability',
    },
    {
      name: 'Standard Scaler',
      route: 'standard-scaler',
      category: 'Preprocessing',
    },
  ],
  variance: [
    {
      name: 'Expectation',
      route: 'expectation',
      category: 'Probability',
    },
    {
      name: 'Standard Scaler',
      route: 'standard-scaler',
      category: 'Preprocessing',
    },
    {
      name: 'Chance Events',
      route: 'chance-events',
      category: 'Probability',
    },
  ],
  'linear-regression': [
    {
      name: 'Polynomial Regression',
      route: 'polynomial-regression',
      category: 'Regression',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
    {
      name: 'Gradient Descent',
      route: 'gradient-descent',
      category: 'Optimization',
    },
  ],
  'polynomial-regression': [
    {
      name: 'Linear Regression',
      route: 'linear-regression',
      category: 'Regression',
    },
    {
      name: 'Gradient Descent',
      route: 'gradient-descent',
      category: 'Optimization',
    },
    {
      name: 'Standard Scaler',
      route: 'standard-scaler',
      category: 'Preprocessing',
    },
  ],
  'logistic-regression': [
    {
      name: 'Decision Tree',
      route: 'decision-tree',
      category: 'Classification',
    },
    {
      name: 'KNN',
      route: 'knn',
      category: 'Classification',
    },
    {
      name: 'Gradient Descent',
      route: 'gradient-descent',
      category: 'Optimization',
    },
  ],
  'anomaly-detection': [
    {
      name: 'K-Means Clustering',
      route: 'k-means',
      category: 'Clustering',
    },
    {
      name: 'DBSCAN Clustering',
      route: 'dbscan',
      category: 'Clustering',
    },
    {
      name: 'Gaussian Mixture Model',
      route: 'gmm',
      category: 'Clustering',
    },
  ],
  'decision-tree': [
    {
      name: 'Ensemble Models',
      route: 'ensemble-models',
      category: 'Classification',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
    {
      name: 'KNN',
      route: 'knn',
      category: 'Classification',
    },
  ],
  'ensemble-models': [
    {
      name: 'Decision Tree',
      route: 'decision-tree',
      category: 'Classification',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
    {
      name: 'KNN',
      route: 'knn',
      category: 'Classification',
    },
  ],
  knn: [
    {
      name: 'Decision Tree',
      route: 'decision-tree',
      category: 'Classification',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
    {
      name: 'K-Means',
      route: 'k-means',
      category: 'Clustering',
    },
    {
      name: 'GMM',
      route: 'gmm',
      category: 'Clustering',
    },
  ],
  'k-means': [
    {
      name: 'GMM',
      route: 'gmm',
      category: 'Clustering',
    },
    {
      name: 'DBSCAN',
      route: 'dbscan',
      category: 'Clustering',
    },
    {
      name: 'KNN',
      route: 'knn',
      category: 'Classification',
    },
  ],
  gmm: [
    {
      name: 'K-Means',
      route: 'k-means',
      category: 'Clustering',
    },
    {
      name: 'DBSCAN',
      route: 'dbscan',
      category: 'Clustering',
    },
    {
      name: 'KNN',
      route: 'knn',
      category: 'Classification',
    },
  ],
  dbscan: [
    {
      name: 'K-Means',
      route: 'k-means',
      category: 'Clustering',
    },
    {
      name: 'GMM',
      route: 'gmm',
      category: 'Clustering',
    },
    {
      name: 'Hierarchical Clustering',
      route: 'hierarchical-clustering',
      category: 'Clustering',
    },
  ],
  'hierarchical-clustering': [
    {
      name: 'K-Means',
      route: 'k-means',
      category: 'Clustering',
    },
    {
      name: 'DBSCAN',
      route: 'dbscan',
      category: 'Clustering',
    },
    {
      name: 'GMM',
      route: 'gmm',
      category: 'Clustering',
    },
  ],
  'gradient-descent': [
    {
      name: 'Linear Regression',
      route: 'linear-regression',
      category: 'Regression',
    },
    {
      name: 'Polynomial Regression',
      route: 'polynomial-regression',
      category: 'Regression',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
  ],
  'minmax-scaler': [
    {
      name: 'Standard Scaler',
      route: 'standard-scaler',
      category: 'Preprocessing',
    },
    {
      name: 'K-Means',
      route: 'k-means',
      category: 'Clustering',
    },
    {
      name: 'Linear Regression',
      route: 'linear-regression',
      category: 'Regression',
    },
  ],
  'standard-scaler': [
    {
      name: 'MinMax Scaler',
      route: 'minmax-scaler',
      category: 'Preprocessing',
    },
    {
      name: 'K-Means',
      route: 'k-means',
      category: 'Clustering',
    },
    {
      name: 'Polynomial Regression',
      route: 'polynomial-regression',
      category: 'Regression',
    },
  ],
  regularization: [
    {
      name: 'Linear Regression',
      route: 'linear-regression',
      category: 'Regression',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
    {
      name: 'Gradient Descent',
      route: 'gradient-descent',
      category: 'Optimization',
    },
  ],
  pca: [
    {
      name: 'K-Means Clustering',
      route: 'k-means',
      category: 'Clustering',
    },
    {
      name: 'DBSCAN',
      route: 'dbscan',
      category: 'Clustering',
    },
    {
      name: 'Anomaly Detection',
      route: 'anomaly-detection',
      category: 'Outlier Detection',
    },
  ],
  tsne: [
    {
      name: 'Principal Component Analysis',
      route: 'pca',
      category: 'Dimensionality Reduction',
    },
    {
      name: 'K-Means',
      route: 'k-means',
      category: 'Clustering',
    },
    {
      name: 'DBSCAN',
      route: 'dbscan',
      category: 'Clustering',
    },
  ],
  'time-series-forecasting': [
    {
      name: 'Linear Regression',
      route: 'linear-regression',
      category: 'Regression',
    },
    {
      name: 'Anomaly Detection',
      route: 'anomaly-detection',
      category: 'Outlier Detection',
    },
    {
      name: 'Gradient Descent',
      route: 'gradient-descent',
      category: 'Optimization',
    },
  ],
  'cnn-playground': [
    {
      name: 'Neural Network Playground',
      route: 'neural-network-playground',
      category: 'Neural Networks',
    },
    {
      name: 'Gradient Descent',
      route: 'gradient-descent',
      category: 'Optimization',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
  ],
  'autoencoder-playground': [
    {
      name: 'Neural Network Playground',
      route: 'neural-network-playground',
      category: 'Neural Networks',
    },
    {
      name: 'PCA',
      route: 'pca',
      category: 'Dimensionality Reduction',
    },
    {
      name: 'Gradient Descent',
      route: 'gradient-descent',
      category: 'Optimization',
    },
  ],
  'lstm-playground': [
    {
      name: 'Neural Network Playground',
      route: 'neural-network-playground',
      category: 'Neural Networks',
    },
    {
      name: 'Gradient Descent',
      route: 'gradient-descent',
      category: 'Optimization',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
  ],
  'neural-network-playground': [
    {
      name: 'CNN Playground',
      route: 'cnn-playground',
      category: 'Neural Networks',
    },
    {
      name: 'Logistic Regression',
      route: 'logistic-regression',
      category: 'Classification',
    },
    {
      name: 'Gradient Descent',
      route: 'gradient-descent',
      category: 'Optimization',
    },
    {
      name: 'K-Nearest Neighbors',
      route: 'knn',
      category: 'Classification',
    },
  ],
}
